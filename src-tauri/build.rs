fn main() {
    println!("cargo:rerun-if-changed=../package.json");
    // Tauri tracks its config, but cached Windows resources also depend on icons.
    println!("cargo:rerun-if-changed=icons");
    println!("cargo:rerun-if-changed=resources/windows");
    println!("cargo:rerun-if-changed=windows-app.manifest");
    println!("cargo:rerun-if-changed=windows/installer-hooks.nsh");
    let windows =
        tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows-app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to build desktop resources");
}
