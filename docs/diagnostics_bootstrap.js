/* R1508 — Minimal always-on launcher and read-only lifecycle status. */
(function () {
  "use strict";
  if (window.__R1508_DIAGNOSTICS_BOOTSTRAP__) return;
  window.__R1508_DIAGNOSTICS_BOOTSTRAP__ = true;

  const SCRIPT_URLS = [
    "./diagnostics_manager.js?v=R1508",
    "./diagnostic_window_manager.js?v=R1508",
    "./diagnostics_modules.js?v=R1508"
  ];
  const REQUIRED_MODULES = [
    "case-change-events", "connected-wip", "standalone-recovery",
    "patient-local-repository", "planner-validation", "planner-performance",
    "simulation-viewer", "current-case-inspector", "hardware-runtime",
    "day0-mechanical-qc", "r1466-distal-test-preset"
  ];
  const loaded = new Set();
  let loading = false;
  let failed = false;
  let launcher = null;
  let statusButton = null;
  let statusPanel = null;
  let statusBody = null;
  let failureInjected = false;
  let failureReason = "";

  function setLabel(text) {
    if (launcher) launcher.textContent = text;
  }

  function statusRow(label, value, good) {
    const line = document.createElement("div");
    line.className = "r1506-status-row";
    const name = document.createElement("span");
    name.textContent = label;
    const result = document.createElement("strong");
    result.textContent = value;
    result.className = good === true ? "is-good" : good === false ? "is-warning" : "";
    line.append(name, result);
    return line;
  }

  function refreshStatus() {
    if (!statusBody) return;
    statusBody.replaceChildren();
    const manager = window.DiagnosticsManager;
    const windowManager = window.DiagnosticWindowManager;
    const modeOn = manager?.isDeveloperModeEnabled?.() === true;
    const life = manager?.getLifecycleDiagnostics?.() || null;
    const win = windowManager?.getStatus?.() || { listenersActive: false, openWindows: 0, activePointer: false };
    const moduleCount = manager?.getModules?.().length || 0;
    const scriptsLoaded = loaded.size;
    const observer = life?.observers?.find(item => item.name === "planner-sink-mutation-observer");

    statusBody.append(
      statusRow("Developer Mode", modeOn ? "ON" : "OFF", !modeOn),
      statusRow("Optional scripts", scriptsLoaded + " / 3 loaded", scriptsLoaded === 0 || scriptsLoaded === 3),
      statusRow("Registered modules", manager ? moduleCount + " / 12" : "0 / 12", !manager || moduleCount === 12),
      statusRow("Event subscriptions", life ? life.subscriptionsActive + " active / " + life.subscriptionsRegistered + " registered" : "0 active / 0 registered", !life || life.subscriptionsActive === 0 && !modeOn),
      statusRow("Lifecycle hooks", life ? life.active + " active / " + life.registered + " registered" : "0 active / 0 registered", !life || life.active === 0 && !modeOn),
      statusRow("Planner observer", observer?.connected ? "CONNECTED" : "DISCONNECTED", !observer?.connected),
      statusRow("Window listeners", win.listenersActive ? "ACTIVE" : "INACTIVE", !win.listenersActive),
      statusRow("Detached windows", String(win.openWindows), win.openWindows === 0),
      statusRow("Pointer capture", win.activePointer ? "ACTIVE" : "NONE", !win.activePointer)
    );
    const note = document.createElement("div");
    note.className = "r1506-status-note";
    note.textContent = failed
      ? "The optional diagnostic load failed: " + (failureReason || "reason unavailable") + ". Clinical application startup is independent. Reload to reset this test state."
      : manager
        ? "Loaded scripts remain in memory after first use. OFF should return active subscriptions, hooks, observer, windows and pointer capture to zero/inactive."
        : "Before first activation, all three optional diagnostic scripts and their modules should remain unloaded.";
    statusBody.appendChild(note);
    if (!manager && loaded.size === 0 && !failureInjected) {
      const failureTest = document.createElement("button");
      failureTest.type = "button";
      failureTest.textContent = "SIMULATE BLOCKED DIAGNOSTIC SCRIPT";
      failureTest.style.cssText = "margin-top:9px;width:100%;border:1px solid #b45309;border-radius:6px;background:#422006;color:#ffedd5;padding:8px;font:700 10px/1.3 system-ui;cursor:pointer";
      failureTest.addEventListener("click", () => {
        if (window.confirm("This test deliberately requests a missing optional diagnostic script. Developer Mode will fail to load; the clinical app should remain usable. Reload afterwards. Continue?")) {
          failureInjected = true;
          refreshStatus();
          void handleClick(true);
        }
      });
      statusBody.appendChild(failureTest);
    }
  }

  function buildStatusUI() {
    statusButton = document.createElement("button");
    statusButton.id = "r1506LifecycleToggle";
    statusButton.type = "button";
    statusButton.textContent = "LIFECYCLE STATUS";
    statusButton.setAttribute("aria-expanded", "false");
    statusButton.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:2147483645;border:1px solid #64748b;border-radius:7px;background:#172033;color:#fff;padding:8px 10px;font:600 10px/1.2 system-ui;letter-spacing:.04em;cursor:pointer;box-shadow:0 2px 8px #0003";
    statusPanel = document.createElement("section");
    statusPanel.id = "r1506LifecyclePanel";
    statusPanel.hidden = true;
    statusPanel.setAttribute("aria-label", "Developer diagnostics lifecycle status");
    statusPanel.style.cssText = "position:fixed;left:12px;bottom:52px;z-index:2147483645;width:min(330px,calc(100vw - 24px));box-sizing:border-box;border:1px solid #64748b;border-radius:9px;background:#111827;color:#e5e7eb;padding:11px 12px;box-shadow:0 8px 28px #0006;font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace";
    const heading = document.createElement("div");
    heading.textContent = "R1508 · DIAGNOSTICS LIFECYCLE";
    heading.style.cssText = "font-weight:800;letter-spacing:.04em;margin-bottom:7px;color:#f8fafc";
    const style = document.createElement("style");
    style.textContent = `
      #r1506LifecyclePanel .r1506-status-row{display:flex;justify-content:space-between;gap:9px;padding:4px 0;border-bottom:1px solid #293548}
      #r1506LifecyclePanel .r1506-status-row span{color:#cbd5e1;flex:1 1 auto}
      #r1506LifecyclePanel .r1506-status-row strong{font-weight:700;text-align:right;color:#fbbf24;flex:0 1 62%;overflow-wrap:anywhere}
      #r1506LifecyclePanel .r1506-status-row strong.is-good{color:#86efac}
      #r1506LifecyclePanel .r1506-status-row strong.is-warning{color:#fbbf24}
      #r1506LifecyclePanel .r1506-status-note{color:#94a3b8;font-size:10px;margin-top:8px}
    `;
    statusBody = document.createElement("div");
    statusPanel.append(heading, style, statusBody);
    document.body.append(statusButton, statusPanel);
    statusButton.addEventListener("click", () => {
      statusPanel.hidden = !statusPanel.hidden;
      statusButton.setAttribute("aria-expanded", String(!statusPanel.hidden));
      if (!statusPanel.hidden) refreshStatus();
    });
    window.addEventListener("developer-mode-changed", refreshStatus);
    window.addEventListener("diagnostic-window-state-changed", refreshStatus);
    refreshStatus();
  }

  function loadScript(url) {
    if (loaded.has(url)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = false;
      script.onload = () => { loaded.add(url); refreshStatus(); resolve(); };
      script.onerror = () => { script.remove(); reject(new Error("Unable to load " + url)); };
      document.head.appendChild(script);
    });
  }

  async function handleClick(simulateFailure = false) {
    const manager = window.DiagnosticsManager;
    if (manager?.build === "R1506") {
      manager.setDeveloperMode(!manager.isDeveloperModeEnabled());
      refreshStatus();
      return;
    }
    if (loading) return;
    loading = true;
    launcher.disabled = true;
    setLabel("DEVELOPER MODE · LOADING…");
    try {
      const urls = simulateFailure
        ? ["./__r1508_intentional_blocked_test__.js?v=R1508", ...SCRIPT_URLS.slice(1)]
        : SCRIPT_URLS;
      for (const url of urls) await loadScript(url);
      const api = window.DiagnosticsManager;
      if (!api || api.build !== "R1506") throw new Error("Diagnostics manager did not initialize (expected R1506 manager runtime).");
      const registered = new Set(api.getModules().map(item => item.id));
      const missing = REQUIRED_MODULES.filter(id => !registered.has(id));
      if (missing.length) throw new Error("Diagnostic modules failed to register: " + missing.join(", ") + ". Reload the application before retrying.");
      failed = false;
      failureReason = "";
      api.setDeveloperMode(true);
    } catch (error) {
      failed = true;
      failureReason = String(error?.message || error);
      console.error("[R1508] Developer diagnostics failed to load:", error);
      setLabel("DEVELOPER MODE · LOAD FAILED — RELOAD");
      launcher.title = String(error?.message || error);
    } finally {
      loading = false;
      launcher.disabled = false;
      if (!failed && window.DiagnosticsManager?.isDeveloperModeEnabled?.() !== true) setLabel("DEVELOPER MODE · OFF");
      refreshStatus();
    }
  }

  function init() {
    launcher = document.getElementById("r1146DevLauncher");
    if (!launcher) {
      launcher = document.createElement("button");
      launcher.id = "r1146DevLauncher";
      launcher.type = "button";
      launcher.title = "Load and toggle Developer Mode";
      launcher.textContent = "DEVELOPER MODE · OFF";
      launcher.style.cssText = "position:fixed;right:14px;top:10px;z-index:2147483646;border:1px solid #64748b;border-radius:7px;background:#172033;color:#fff;padding:7px 11px;font:600 11px/1.2 system-ui;letter-spacing:.06em;cursor:pointer;box-shadow:0 2px 8px #0003";
      document.body.appendChild(launcher);
    }

    // One administrator setting controls BOTH floating diagnostic controls:
    // top-right Developer Mode launcher and bottom-left Lifecycle Status button/panel.
    // Hiding controls does not disable diagnostic capture, lazy loading or monitoring.
    const showDiagnosticControls =
      window.APP_CONFIG?.diagnostics?.showGlobalDeveloperModeButton !== false;
    if (!showDiagnosticControls) {
      launcher.hidden = true;
      launcher.style.setProperty("display", "none", "important");
      launcher.setAttribute("aria-hidden", "true");
      launcher.tabIndex = -1;
    }
    launcher.addEventListener("click", () => { void handleClick(false); });
    launcher.setAttribute("aria-pressed", "false");
    setLabel("DEVELOPER MODE · OFF");
    buildStatusUI();
    if (!showDiagnosticControls) {
      statusButton.hidden = true;
      statusButton.style.setProperty("display", "none", "important");
      statusButton.setAttribute("aria-hidden", "true");
      statusButton.tabIndex = -1;
      statusPanel.hidden = true;
      statusPanel.style.setProperty("display", "none", "important");
      statusPanel.setAttribute("aria-hidden", "true");
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
