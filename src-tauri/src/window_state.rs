//! Main-window geometry persistence (V6-03b).
//!
//! The main window remembers its last logical size and position across
//! launches in `<app-config-dir>/window-state.json`. Geometry is captured on
//! the main window's close-to-tray close (before hiding) and on the normal
//! `RunEvent::Exit` path — never on every Resize/Move event, so a drag or
//! resize does not flood the disk. Detached Logs/Settings panes are not routed
//! here, so they cannot overwrite the main window's saved geometry.
//!
//! Parsing/clamping is pure and unit-tested: a corrupt or missing file is
//! ignored quietly, out-of-range dimensions are clamped to the V6 window
//! contract (`600x700` minimum, `10000` maximum), and the saved position is
//! kept only when both coordinates are present and inside a generous sane
//! range (`|x|, |y| <= 100000`).

use std::io::Write;
use std::path::Path;

#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Runtime};

/// Minimum main-window width (matches `tauri.conf.json` `minWidth`).
pub const MIN_WIDTH: f64 = 600.0;
/// Minimum main-window height (matches `tauri.conf.json` `minHeight`).
pub const MIN_HEIGHT: f64 = 700.0;
/// Upper bound for persisted dimensions; anything larger is clamped down.
pub const MAX_DIMENSION: f64 = 10_000.0;
/// Largest absolute x/y coordinate accepted; anything outside drops both.
pub const MAX_POSITION_ABS: f64 = 100_000.0;
/// File name inside the app config dir.
pub const FILE_NAME: &str = "window-state.json";

/// A monitor's logical-pixel rectangle, kept independent of Tauri so the
/// restore-position validation is pure and unit-testable.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl MonitorRect {
    /// True when the window rectangle overlaps this monitor by a positive
    /// area. Touching only an edge does not count.
    pub fn intersects(&self, x: f64, y: f64, width: f64, height: f64) -> bool {
        x < self.x + self.width
            && x + width > self.x
            && y < self.y + self.height
            && y + height > self.y
    }
}

/// Drop the saved position when it no longer intersects any current monitor
/// (for example a display was disconnected since the geometry was saved).
///
/// An empty monitor list means the platform could not enumerate displays;
/// the saved position is then kept untouched rather than discarded. On
/// Wayland the compositor may refuse position reads/queries, so callers keep
/// the same tolerant fallback and log positioning failures instead of failing
/// startup.
pub fn fit_position_to_monitors(
    geometry: &WindowGeometry,
    monitors: &[MonitorRect],
) -> WindowGeometry {
    let (Some(x), Some(y)) = (geometry.x, geometry.y) else {
        return *geometry;
    };
    if monitors.is_empty()
        || monitors
            .iter()
            .any(|monitor| monitor.intersects(x, y, geometry.width, geometry.height))
    {
        return *geometry;
    }
    WindowGeometry {
        x: None,
        y: None,
        ..*geometry
    }
}

/// Convert a live Tauri monitor into its logical rectangle.
fn monitor_to_rect(monitor: &tauri::Monitor) -> Option<MonitorRect> {
    let scale = monitor.scale_factor();
    if !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let position = monitor.position().to_logical::<f64>(scale);
    let size = monitor.size().to_logical::<f64>(scale);
    if size.width <= 0.0 || size.height <= 0.0 {
        return None;
    }
    Some(MonitorRect {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    })
}

/// Saved logical-pixel geometry of the main window.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WindowGeometry {
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
}

/// Clamp/validate raw parsed values into a geometry the app may apply.
///
/// Dimensions must be finite and are clamped to
/// `[MIN_WIDTH, MAX_DIMENSION]` / `[MIN_HEIGHT, MAX_DIMENSION]`. The position
/// survives only if both coordinates are present, finite and within
/// `[-MAX_POSITION_ABS, MAX_POSITION_ABS]`; otherwise both are dropped.
pub fn normalize_geometry(
    width: f64,
    height: f64,
    x: Option<f64>,
    y: Option<f64>,
) -> Option<WindowGeometry> {
    if !width.is_finite() || !height.is_finite() {
        return None;
    }
    let width = width.clamp(MIN_WIDTH, MAX_DIMENSION);
    let height = height.clamp(MIN_HEIGHT, MAX_DIMENSION);
    let (x, y) = match (x, y) {
        (Some(x), Some(y))
            if x.is_finite()
                && y.is_finite()
                && x.abs() <= MAX_POSITION_ABS
                && y.abs() <= MAX_POSITION_ABS =>
        {
            (Some(x), Some(y))
        }
        _ => (None, None),
    };
    Some(WindowGeometry {
        width,
        height,
        x,
        y,
    })
}

/// Parse persisted JSON into a clamped [`WindowGeometry`].
///
/// Returns `None` for corrupt JSON, a missing/ill-typed dimension, or a
/// non-finite value; the caller ignores it silently (debug log).
pub fn parse_geometry(json: &str) -> Option<WindowGeometry> {
    let raw: WindowGeometry = serde_json::from_str(json).ok()?;
    normalize_geometry(raw.width, raw.height, raw.x, raw.y)
}

/// Serialise a geometry as the persisted JSON document.
pub fn serialize_geometry(geometry: &WindowGeometry) -> Result<String, String> {
    serde_json::to_string_pretty(geometry).map_err(|e| e.to_string())
}

/// Read `window-state.json` from `dir`. Missing/corrupt files return `None`
/// with a debug log and never fail startup.
pub fn load_geometry(dir: &Path) -> Option<WindowGeometry> {
    let path = dir.join(FILE_NAME);
    let contents = match std::fs::read_to_string(&path) {
        Ok(contents) => contents,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            log::debug!("[WINDOW] no saved window geometry at {}", path.display());
            return None;
        }
        Err(e) => {
            log::debug!(
                "[WINDOW] could not read saved window geometry '{}': {}",
                path.display(),
                e
            );
            return None;
        }
    };
    match parse_geometry(&contents) {
        Some(geometry) => Some(geometry),
        None => {
            log::debug!(
                "[WINDOW] ignoring corrupt window geometry at '{}'",
                path.display()
            );
            None
        }
    }
}

/// Write `geometry` to `<dir>/window-state.json`, creating the directory if
/// needed. Mirrors `config::atomic_write_json`: a sibling temp file is created
/// with mode 0600 via `create_new(true)` (pre-clearing any stale sidecar),
/// written, fsynced, renamed over the destination, and the parent directory is
/// best-effort fsynced, so a crash cannot leave a half-written or
/// world-readable geometry document in place.
pub fn save_geometry(dir: &Path, geometry: &WindowGeometry) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("create config dir failed: {e}"))?;
    let json = serialize_geometry(geometry)?;
    let path = dir.join(FILE_NAME);
    let tmp = dir.join(format!("{FILE_NAME}.tmp"));

    // Pre-clear any stale sidecar from a previous crash between temp-write and
    // rename; otherwise create_new(true) would fail with AlreadyExists forever.
    if let Err(e) = std::fs::remove_file(&tmp) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return Err(format!(
                "remove stale temp geometry '{}' failed: {e}",
                tmp.display()
            ));
        }
    }

    #[cfg(unix)]
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(|e| format!("create temp geometry '{}' failed: {e}", tmp.display()))?;

    #[cfg(not(unix))]
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|e| format!("create temp geometry '{}' failed: {e}", tmp.display()))?;

    let write_result = file
        .write_all(json.as_bytes())
        .and_then(|()| file.sync_all())
        .map_err(|e| format!("write temp geometry '{}' failed: {e}", tmp.display()));
    drop(file);
    if let Err(e) = write_result {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }

    if let Err(e) = std::fs::rename(&tmp, &path) {
        // On Windows a rename over an existing file can fail; replace it.
        let _ = std::fs::remove_file(&path);
        if let Err(retry) = std::fs::rename(&tmp, &path) {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!(
                "rename geometry failed: {e}; retry failed: {retry}"
            ));
        }
    }

    #[cfg(unix)]
    {
        if let Ok(dir_handle) = std::fs::File::open(dir) {
            if let Err(e) = dir_handle.sync_all() {
                log::warn!(
                    "[WINDOW] failed to fsync window-state dir '{}': {}",
                    dir.display(),
                    e
                );
            }
        }
    }

    Ok(())
}

/// Build a logical-pixel geometry from live window measurements.
pub fn capture_from_parts(
    size: PhysicalSize<u32>,
    position: Option<PhysicalPosition<i32>>,
    scale_factor: f64,
) -> WindowGeometry {
    let scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    let logical_size = size.to_logical::<f64>(scale);
    let logical_pos = position.map(|p| p.to_logical::<f64>(scale));
    let normalized = normalize_geometry(
        logical_size.width,
        logical_size.height,
        logical_pos.map(|p| p.x),
        logical_pos.map(|p| p.y),
    );
    normalized.unwrap_or(WindowGeometry {
        width: MIN_WIDTH,
        height: MIN_HEIGHT,
        x: None,
        y: None,
    })
}

/// Capture the logical geometry of a live `tauri::Window`.
pub fn capture_window<R: Runtime>(window: &tauri::Window<R>) -> Option<WindowGeometry> {
    let size = window.inner_size().ok()?;
    let position = window.outer_position().ok();
    let scale = window.scale_factor().unwrap_or(1.0);
    Some(capture_from_parts(size, position, scale))
}

/// Capture the logical geometry of a live `tauri::WebviewWindow`.
pub fn capture_webview_window<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Option<WindowGeometry> {
    let size = window.inner_size().ok()?;
    let position = window.outer_position().ok();
    let scale = window.scale_factor().unwrap_or(1.0);
    Some(capture_from_parts(size, position, scale))
}

/// Resolve the app config dir, logging at debug on failure.
fn app_config_dir<R: Runtime>(app: &AppHandle<R>) -> Option<std::path::PathBuf> {
    match app.path().app_config_dir() {
        Ok(dir) => Some(dir),
        Err(e) => {
            log::warn!("[WINDOW] could not resolve app config dir: {}", e);
            None
        }
    }
}

/// Persist `geometry` for the running app. Errors are logged, never fatal.
pub fn save_for_app<R: Runtime>(app: &AppHandle<R>, geometry: &WindowGeometry) {
    let Some(dir) = app_config_dir(app) else {
        return;
    };
    if let Err(e) = save_geometry(&dir, geometry) {
        log::warn!("[WINDOW] could not save window geometry: {}", e);
    }
}

/// Capture and persist the current main-window geometry from a `Window`.
pub fn save_main_window<R: Runtime>(window: &tauri::Window<R>) {
    let Some(geometry) = capture_window(window) else {
        log::debug!("[WINDOW] could not measure main window; geometry not saved");
        return;
    };
    save_for_app(window.app_handle(), &geometry);
}

/// Capture and persist the current main-window geometry from a
/// `WebviewWindow`.
pub fn save_main_webview_window<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let Some(geometry) = capture_webview_window(window) else {
        log::debug!("[WINDOW] could not measure main window; geometry not saved");
        return;
    };
    save_for_app(window.app_handle(), &geometry);
}

/// Apply `geometry` to the main window; per-call errors are logged as warns.
pub fn apply_geometry<R: Runtime>(window: &tauri::WebviewWindow<R>, geometry: &WindowGeometry) {
    if let Err(e) = window.set_size(tauri::LogicalSize::new(geometry.width, geometry.height)) {
        log::warn!("[WINDOW] failed to restore window size: {}", e);
    }
    if let (Some(x), Some(y)) = (geometry.x, geometry.y) {
        if let Err(e) = window.set_position(tauri::LogicalPosition::new(x, y)) {
            log::warn!("[WINDOW] failed to restore window position: {}", e);
        }
    }
}

/// Load the saved geometry and apply it to the `main` window during setup.
///
/// A saved position that intersects no current monitor is dropped and the
/// window is re-centered there instead. Monitor enumeration failures (and
/// Wayland position-set refusals) are logged, never fatal.
pub fn apply_saved_geometry<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else {
        log::debug!("[WINDOW] no main window yet; skipping saved geometry");
        return;
    };
    let Some(dir) = app_config_dir(app) else {
        return;
    };
    let Some(mut geometry) = load_geometry(&dir) else {
        return;
    };
    let had_position = geometry.x.is_some() && geometry.y.is_some();
    match window.available_monitors() {
        Ok(monitors) => {
            let rects: Vec<MonitorRect> = monitors.iter().filter_map(monitor_to_rect).collect();
            if !rects.is_empty() {
                let fitted = fit_position_to_monitors(&geometry, &rects);
                if had_position && fitted.x.is_none() {
                    log::info!(
                        "[WINDOW] saved position intersects no current monitor; centering instead"
                    );
                }
                geometry = fitted;
            }
        }
        Err(e) => {
            // Wayland compositors may not expose monitor enumeration; keep the
            // saved position and let set_position report any refusal.
            log::debug!(
                "[WINDOW] could not enumerate monitors ({}); keeping saved position",
                e
            );
        }
    }
    apply_geometry(&window, &geometry);
    if had_position && geometry.x.is_none() {
        if let Err(e) = window.center() {
            log::warn!(
                "[WINDOW] failed to center window after dropping off-screen position: {}",
                e
            );
        }
    }
    log::info!(
        "[WINDOW] restored main window geometry {}x{} at ({:?}, {:?})",
        geometry.width,
        geometry.height,
        geometry.x,
        geometry.y
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_geometry_accepts_valid_document_and_clamps() {
        let g = parse_geometry(r#"{"width": 800, "height": 900, "x": 120, "y": -40}"#)
            .expect("valid geometry");
        assert_eq!(
            (g.width, g.height, g.x, g.y),
            (800.0, 900.0, Some(120.0), Some(-40.0))
        );

        // Below the V6 minimum: clamped up.
        let small = parse_geometry(r#"{"width": 100, "height": 200}"#).expect("clamped small");
        assert_eq!((small.width, small.height), (MIN_WIDTH, MIN_HEIGHT));
        assert_eq!((small.x, small.y), (None, None));

        // Above the maximum: clamped down.
        let huge = parse_geometry(r#"{"width": 50000, "height": 99999, "x": 1, "y": 2}"#)
            .expect("clamped huge");
        assert_eq!((huge.width, huge.height), (MAX_DIMENSION, MAX_DIMENSION));
        assert_eq!((huge.x, huge.y), (Some(1.0), Some(2.0)));
    }

    #[test]
    fn parse_geometry_drops_out_of_range_or_partial_positions() {
        let far = parse_geometry(r#"{"width": 760, "height": 860, "x": 100001, "y": 0}"#)
            .expect("dimensions still valid");
        assert_eq!((far.x, far.y), (None, None), "far x drops both");

        let partial = parse_geometry(r#"{"width": 760, "height": 860, "x": 10}"#)
            .expect("missing y drops position");
        assert_eq!((partial.x, partial.y), (None, None));

        let at_limit =
            parse_geometry(r#"{"width": 760, "height": 860, "x": -100000, "y": 100000}"#)
                .expect("limit is inclusive");
        assert_eq!(
            (at_limit.x, at_limit.y),
            (Some(-MAX_POSITION_ABS), Some(MAX_POSITION_ABS))
        );
    }

    #[test]
    fn parse_geometry_rejects_corrupt_and_invalid_documents() {
        for corrupt in [
            "",
            "{not json",
            "null",
            "[]",
            r#"{"width": 760}"#,
            r#"{"width": "760", "height": 860}"#,
            r#"{"width": 760, "height": 860, "x": "left"}"#,
        ] {
            assert!(
                parse_geometry(corrupt).is_none(),
                "corrupt document must be ignored: {corrupt}"
            );
        }
    }

    #[test]
    fn load_geometry_ignores_missing_and_corrupt_files() {
        let dir = std::env::temp_dir().join(format!(
            "presencejam-test-window-state-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        assert!(load_geometry(&dir).is_none(), "missing file is ignored");
        std::fs::write(dir.join(FILE_NAME), b"{broken").unwrap();
        assert!(load_geometry(&dir).is_none(), "corrupt file is ignored");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_and_load_round_trip_geometry() {
        let dir = std::env::temp_dir().join(format!(
            "presencejam-test-window-state-rt-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let geometry = WindowGeometry {
            width: 820.0,
            height: 900.0,
            x: Some(100.0),
            y: Some(50.0),
        };
        save_geometry(&dir, &geometry).expect("save should succeed");
        let loaded = load_geometry(&dir).expect("saved file should load");
        assert_eq!(loaded, geometry);
        assert!(
            !dir.join(format!("{FILE_NAME}.tmp")).exists(),
            "temp file must be renamed away"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn save_geometry_writes_atomically_with_mode_0600_and_preclears_stale_tmp() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!(
            "presencejam-test-window-state-mode-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let geometry = WindowGeometry {
            width: 760.0,
            height: 860.0,
            x: Some(10.0),
            y: Some(20.0),
        };

        // A leftover temp sidecar from a prior crash must be replaced, not
        // cause create_new(true) to fail.
        let tmp = dir.join(format!("{FILE_NAME}.tmp"));
        std::fs::write(&tmp, b"stale").unwrap();
        save_geometry(&dir, &geometry).expect("save must pre-clear stale tmp");

        let path = dir.join(FILE_NAME);
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "window-state.json must be created 0600");
        assert!(!tmp.exists(), "temp sidecar must be renamed away");
        assert_eq!(load_geometry(&dir).unwrap(), geometry);

        // Overwriting an existing destination keeps the 0600 mode too.
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        let updated = WindowGeometry {
            width: 800.0,
            ..geometry
        };
        save_geometry(&dir, &updated).expect("overwrite should succeed");
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "replacement window-state.json must be 0600");
        assert_eq!(load_geometry(&dir).unwrap(), updated);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn capture_converts_physical_to_logical_and_clamps() {
        let geometry = capture_from_parts(
            PhysicalSize::new(1520, 1720),
            Some(PhysicalPosition::new(200, 100)),
            2.0,
        );
        assert_eq!(
            (geometry.width, geometry.height, geometry.x, geometry.y),
            (760.0, 860.0, Some(100.0), Some(50.0))
        );

        // Tiny physical size clamps to the V6 minimum even at 1x.
        let tiny = capture_from_parts(PhysicalSize::new(10, 10), None, 1.0);
        assert_eq!((tiny.width, tiny.height), (MIN_WIDTH, MIN_HEIGHT));
        assert_eq!((tiny.x, tiny.y), (None, None));
    }

    /// V6-03b window contract: tauri.conf.json main window is 760x860 with a
    /// 600x700 minimum, starts hidden so setup can restore geometry before the
    /// first paint, and the persistence bounds match that minimum.
    #[test]
    fn tauri_conf_pins_the_v6_window_contract() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json JSON");
        let main = conf["app"]["windows"]
            .as_array()
            .expect("windows array")
            .iter()
            .find(|w| w["label"] == "main")
            .expect("main window must be declared");
        assert_eq!(main["width"], 760);
        assert_eq!(main["height"], 860);
        assert_eq!(main["minWidth"], 600);
        assert_eq!(main["minHeight"], 700);
        assert_eq!(
            main["visible"], false,
            "the main window must start hidden so restored geometry never flashes centred first"
        );
        assert_eq!(MIN_WIDTH, 600.0);
        assert_eq!(MIN_HEIGHT, 700.0);
    }

    #[test]
    fn fit_position_keeps_a_position_on_a_current_monitor() {
        let monitor = MonitorRect {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1080.0,
        };
        let geometry = WindowGeometry {
            width: 760.0,
            height: 860.0,
            x: Some(100.0),
            y: Some(80.0),
        };
        assert_eq!(
            fit_position_to_monitors(&geometry, &[monitor]),
            geometry,
            "a visible on-monitor position must be preserved"
        );
        // Touching the monitor edge with a positive overlap still counts.
        let edge = WindowGeometry {
            x: Some(1800.0),
            y: Some(960.0),
            ..geometry
        };
        assert_eq!(fit_position_to_monitors(&edge, &[monitor]), edge);
    }

    #[test]
    fn fit_position_drops_disconnected_display_position() {
        let remaining = MonitorRect {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1080.0,
        };
        let on_removed_secondary = WindowGeometry {
            width: 760.0,
            height: 860.0,
            x: Some(2600.0),
            y: Some(200.0),
        };
        let fitted = fit_position_to_monitors(&on_removed_secondary, &[remaining]);
        assert_eq!(
            (fitted.x, fitted.y),
            (None, None),
            "a position on a disconnected monitor must be dropped so the window centers"
        );
        assert_eq!((fitted.width, fitted.height), (760.0, 860.0));
    }

    #[test]
    fn fit_position_handles_negative_and_multi_monitor_layouts() {
        let monitors = [
            MonitorRect {
                x: 0.0,
                y: 0.0,
                width: 1920.0,
                height: 1080.0,
            },
            MonitorRect {
                x: -1280.0,
                y: 0.0,
                width: 1280.0,
                height: 1024.0,
            },
        ];
        let left = WindowGeometry {
            width: 760.0,
            height: 860.0,
            x: Some(-900.0),
            y: Some(50.0),
        };
        assert_eq!(
            fit_position_to_monitors(&left, &monitors),
            left,
            "a negative-coordinate monitor is still a real monitor"
        );
        let off = WindowGeometry {
            x: Some(-5000.0),
            y: Some(50.0),
            ..left
        };
        assert_eq!(
            fit_position_to_monitors(&off, &monitors).x,
            None,
            "a position outside every monitor rect is dropped"
        );
        // An empty monitor list (enumeration unavailable, e.g. Wayland) keeps
        // the saved position rather than discarding it.
        assert_eq!(fit_position_to_monitors(&left, &[]), left);
    }

    /// Setup must restore the saved geometry and the live close/exit hooks
    /// must save it — pinned at the source because those hooks need a live
    /// Tauri app/window that no hermetic unit test can construct.
    #[test]
    fn geometry_hooks_are_wired_in_setup_close_and_exit() {
        let app_src = include_str!("app.rs");
        let prod = app_src
            .split("#[cfg(test)]\nmod tests")
            .next()
            .expect("app.rs has a tests module");
        let setup_idx = prod
            .find(".setup(move |app|")
            .expect("setup closure must exist");
        let setup_body = &prod[setup_idx..];
        let surfaces = setup_body
            .find("setup_gui_surfaces(app)")
            .expect("setup must call setup_gui_surfaces");
        let apply = setup_body
            .find("window_state::apply_saved_geometry")
            .expect("setup must restore saved window geometry");
        assert!(
            surfaces < apply,
            "saved geometry must be applied after setup_gui_surfaces"
        );
        let show = setup_body
            .find("window.show()")
            .expect("setup must show the main window after restoring geometry");
        assert!(
            apply < show,
            "the main window must start hidden and show only after restored geometry is applied"
        );
        assert!(
            setup_body.contains("if !start_hidden"),
            "start-minimized launches must not be shown after geometry restore"
        );
        let close_idx = prod
            .find("tauri::WindowEvent::CloseRequested")
            .expect("CloseRequested arm must exist");
        let close_tail = &prod[close_idx..];
        let save = close_tail
            .find("window_state::save_main_window")
            .expect("CloseRequested must save main-window geometry");
        let hide = close_tail
            .find("window.hide()")
            .expect("CloseRequested must still hide");
        assert!(
            save < hide,
            "geometry must be saved before the window is hidden"
        );
        let exit_idx = prod
            .find("tauri::RunEvent::Exit")
            .expect("RunEvent::Exit arm must exist");
        let exit_tail = &prod[exit_idx..];
        assert!(
            exit_tail.contains("window_state::save_main_webview_window"),
            "RunEvent::Exit must save main-window geometry"
        );
    }
}
