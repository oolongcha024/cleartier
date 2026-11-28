import { useLayoutEffect } from 'react';
import type { DesktopWindowState } from '../../platform/contracts';

let send: ((state: DesktopWindowState) => Promise<void>) | undefined;
let route = '/';
const holds = new Set<symbol>();

function publish() {
  void send?.({ route, protected: holds.size > 0 }).catch(() => {
    // The native window may already be gone during renderer cleanup.
  });
}

export function useWindowReporter(pathname: string, report: typeof send) {
  useLayoutEffect(() => {
    if (route === pathname) return;
    route = pathname;
    publish();
  }, [pathname]);
  useLayoutEffect(() => {
    send = report;
    publish();
    return () => {
      if (send === report) send = undefined;
    };
  }, [report]);
}

function holdWindow() {
  const hold = Symbol();
  holds.add(hold);
  if (holds.size === 1) publish();
  return () => {
    if (holds.delete(hold) && holds.size === 0) publish();
  };
}

export function useWindowProtection(active: boolean) {
  useLayoutEffect(() => {
    if (active) return holdWindow();
  }, [active]);
}
