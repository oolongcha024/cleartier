use super::{Geometry, Report};
use std::time::{Duration, Instant};

const UNLOAD_DELAY: Duration = Duration::from_secs(30);

#[derive(Default)]
enum Phase {
    #[default]
    Absent,
    Creating,
    Visible,
    Hidden {
        deadline: Instant,
    },
    Destroying {
        deadline: Instant,
        reopen: bool,
    },
}

pub(super) enum Open {
    Reveal,
    Create(WindowSetup),
}

pub(super) struct WindowSetup {
    pub epoch: u64,
    pub route: String,
    pub geometry: Option<Geometry>,
    pub maximized: bool,
}

struct DocumentReport {
    revision: u64,
    protected: bool,
}

#[derive(Default)]
pub(in crate::desktop) struct MainWindow {
    phase: Phase,
    native_operations: usize,
    epoch: u64,
    document: u64,
    report: Option<DocumentReport>,
    route: Option<String>,
    geometry: Option<Geometry>,
    maximized: bool,
    tray_exit_requested: bool,
}

impl MainWindow {
    pub(super) fn open(&mut self) -> Option<Open> {
        match &mut self.phase {
            Phase::Absent => {
                self.phase = Phase::Creating;
                self.epoch += 1;
                self.document = 0;
                self.report = None;
                Some(Open::Create(WindowSetup {
                    epoch: self.epoch,
                    route: self.route.clone().unwrap_or_else(|| "/".into()),
                    geometry: self.geometry,
                    maximized: self.maximized,
                }))
            }
            Phase::Creating => None,
            Phase::Visible | Phase::Hidden { .. } => {
                self.phase = Phase::Visible;
                Some(Open::Reveal)
            }
            Phase::Destroying { reopen, .. } => {
                *reopen = true;
                None
            }
        }
    }

    pub(super) fn created(&mut self, epoch: u64, success: bool) -> bool {
        if self.epoch != epoch || !matches!(self.phase, Phase::Creating) {
            return false;
        }
        self.tray_exit_requested = false;
        self.phase = if success {
            Phase::Visible
        } else {
            Phase::Absent
        };
        true
    }

    pub(super) fn remember_geometry(&mut self, geometry: Geometry) {
        self.geometry = Some(geometry);
    }

    pub(super) fn hidden(&mut self, now: Instant, maximized: bool) -> Option<Instant> {
        if !matches!(self.phase, Phase::Visible) {
            return None;
        }
        self.maximized = maximized;
        let deadline = now + UNLOAD_DELAY;
        self.phase = Phase::Hidden { deadline };
        Some(deadline)
    }

    pub(super) fn begin_native_operation(&mut self) -> bool {
        if matches!(self.phase, Phase::Absent | Phase::Destroying { .. }) {
            return false;
        }
        self.native_operations += 1;
        true
    }

    pub(super) fn finish_native_operation(&mut self) -> bool {
        self.native_operations -= 1;
        self.native_operations == 0 && matches!(self.phase, Phase::Hidden { .. })
    }

    pub(super) fn begin_unload(&mut self, now: Instant) -> bool {
        let Phase::Hidden { deadline } = self.phase else {
            return false;
        };
        if now < deadline
            || self.native_operations > 0
            || !self.report.as_ref().is_some_and(|report| !report.protected)
        {
            return false;
        }
        self.phase = Phase::Destroying {
            deadline,
            reopen: false,
        };
        true
    }

    pub(super) fn destroy_failed(&mut self) {
        if let Phase::Destroying { deadline, .. } = self.phase {
            self.phase = Phase::Hidden { deadline };
        }
    }

    pub(super) fn destroyed(&mut self) -> bool {
        self.tray_exit_requested = matches!(self.phase, Phase::Destroying { .. });
        let reopen = matches!(self.phase, Phase::Destroying { reopen: true, .. });
        self.phase = Phase::Absent;
        self.report = None;
        reopen
    }

    pub(super) fn take_tray_exit_request(&mut self) -> bool {
        // Wry reports the last-window exit request immediately after destruction.
        std::mem::take(&mut self.tray_exit_requested)
    }

    pub(super) fn is_unloaded(&self) -> bool {
        !matches!(self.phase, Phase::Visible | Phase::Hidden { .. })
    }

    pub(super) fn document_started(&mut self, epoch: u64) {
        if self.document_for(epoch).is_some() {
            self.document += 1;
            self.report = None;
        }
    }

    pub(super) fn document_for(&self, epoch: u64) -> Option<u64> {
        (self.epoch == epoch
            && matches!(
                self.phase,
                Phase::Creating | Phase::Visible | Phase::Hidden { .. }
            ))
        .then_some(self.document)
    }

    pub(super) fn receive_report(&mut self, report: Report) -> bool {
        if self.document_for(report.epoch) != Some(report.document)
            || self
                .report
                .as_ref()
                .is_some_and(|last| report.revision <= last.revision)
        {
            return false;
        }
        if let Some(route) = report.route.as_str().filter(|route| is_app_path(route)) {
            self.route = Some(route.to_owned());
        }
        self.report = Some(DocumentReport {
            revision: report.revision,
            protected: report.protected,
        });
        true
    }
}

fn is_app_path(route: &str) -> bool {
    route.len() <= 2048
        && route.starts_with('/')
        && !route.starts_with("//")
        && !route.contains(['\\', '#', '?'])
        && !route.chars().any(char::is_control)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn start_build(window: &mut MainWindow) -> WindowSetup {
        let Some(Open::Create(setup)) = window.open() else {
            panic!("expected one window build");
        };
        assert!(window.open().is_none());
        setup
    }

    fn open_window(window: &mut MainWindow) -> u64 {
        let setup = start_build(window);
        assert!(window.created(setup.epoch, true));
        setup.epoch
    }

    fn report(epoch: u64, document: u64, revision: u64, protected: bool) -> Report {
        Report {
            epoch,
            document,
            revision,
            route: json!("/networks"),
            protected,
        }
    }

    #[test]
    fn reopening_cancels_the_previous_tray_deadline() {
        let mut window = MainWindow::default();
        let epoch = open_window(&mut window);
        assert!(window.receive_report(report(epoch, 0, 1, false)));
        let now = Instant::now();
        let first_deadline = window.hidden(now, false).unwrap();

        assert!(matches!(window.open(), Some(Open::Reveal)));
        assert!(!window.begin_unload(first_deadline));

        let next_deadline = window.hidden(first_deadline, false).unwrap();
        assert!(!window.begin_unload(first_deadline));
        assert!(window.begin_unload(next_deadline));
    }

    #[test]
    fn unload_waits_for_the_current_document_and_its_protection() {
        let mut window = MainWindow::default();
        let epoch = open_window(&mut window);
        assert!(window.receive_report(report(epoch, 0, 20, false)));
        let deadline = window.hidden(Instant::now(), false).unwrap();

        window.document_started(epoch);
        let document = window.document_for(epoch).unwrap();
        assert!(!window.receive_report(report(epoch, 0, 21, false)));
        assert!(!window.begin_unload(deadline));
        assert!(window.receive_report(report(epoch, document, 1, true)));
        assert!(!window.receive_report(report(epoch, document, 1, false)));
        assert!(!window.begin_unload(deadline));
        assert!(window.receive_report(report(epoch, document, 2, false)));
        assert!(window.begin_unload(deadline));
    }

    #[test]
    fn unload_waits_for_all_native_operations_across_document_reload() {
        let mut window = MainWindow::default();
        let epoch = open_window(&mut window);
        assert!(window.begin_native_operation());
        let deadline = window.hidden(Instant::now(), false).unwrap();
        assert!(window.begin_native_operation());

        window.document_started(epoch);
        let document = window.document_for(epoch).unwrap();
        assert!(window.receive_report(report(epoch, document, 1, false)));
        assert!(!window.begin_unload(deadline));
        assert!(!window.finish_native_operation());
        assert!(!window.begin_unload(deadline));
        assert!(window.finish_native_operation());
        assert!(window.begin_unload(deadline));
        assert!(!window.begin_native_operation());
    }

    #[test]
    fn requests_to_open_while_destroying_rebuild_once_and_keep_the_app_alive() {
        let mut window = MainWindow::default();
        let epoch = open_window(&mut window);
        let mut initial_report = report(epoch, 0, 1, false);
        initial_report.route = json!("/settings/new-page");
        assert!(window.receive_report(initial_report));
        let deadline = window.hidden(Instant::now(), true).unwrap();
        assert!(window.begin_unload(deadline));
        assert!(window.open().is_none());
        assert!(window.open().is_none());
        assert!(window.destroyed());
        let reopened = start_build(&mut window);
        assert!(window.take_tray_exit_request());
        assert!(!window.take_tray_exit_request());
        assert_ne!(reopened.epoch, epoch);
        assert_eq!(reopened.route, "/settings/new-page");
        assert!(reopened.maximized);
        assert!(!window.receive_report(report(epoch, 0, 2, false)));
    }

    #[test]
    fn invalid_routes_do_not_drop_protection_or_overwrite_the_last_route() {
        let mut window = MainWindow::default();
        let epoch = open_window(&mut window);
        assert!(window.receive_report(report(epoch, 0, 1, false)));
        let deadline = window.hidden(Instant::now(), false).unwrap();

        let mut invalid = report(epoch, 0, 2, true);
        invalid.route = json!(17);
        assert!(window.receive_report(invalid));
        assert!(!window.begin_unload(deadline));
        let mut unprotected = report(epoch, 0, 3, false);
        unprotected.route = json!("//other.example/");
        assert!(window.receive_report(unprotected));
        assert!(window.begin_unload(deadline));
        assert!(!window.destroyed());
        assert_eq!(start_build(&mut window).route, "/networks");
    }

    #[test]
    fn unexpected_destruction_does_not_consume_an_exit_request() {
        let mut window = MainWindow::default();
        open_window(&mut window);
        assert!(!window.destroyed());
        assert!(!window.take_tray_exit_request());
    }
}
