/*
 * Graphics setting for the Unity games, so slower computers keep up.
 *
 * Unity draws at window size x devicePixelRatio. Three settings:
 *   Low    - at most 960x540 (about half the pixels of a 1366x768 Chromebook screen)
 *   Medium - at most 1280x720
 *   High   - about 1x the window (Retina screens kept near 1920 pixels wide)
 * The browser scales the picture up to fill the window, so a lower setting looks softer but takes much less work
 * from the graphics chip.
 *
 * The start depends on the device: Chromebooks and devices with 2 cores or 2 GB start on Low, 4 cores or 4 GB on
 * Medium, everything else on High. A browser that draws without the graphics chip (software WebGL, such as
 * SwiftShader, when hardware acceleration is off or the chip is blocked) can be ten times slower; it starts on Low,
 * and Low then draws at most 640x360. While a game runs, the frame rate is checked: if it stays under 30 frames a
 * second, the setting steps down one level (and starts there next time). A setting the player picks in the cloud
 * save panel is never changed for them.
 *
 * Load this before the game starts. Pages that pass devicePixelRatio to createUnityInstance use GamePerf.ratio(),
 * and every page calls GamePerf.attach(instance.Module) once the game runs, so a change applies straight away.
 *
 *   <script src="/games/shared/perf.js?v=4"></script>
 */
(function () {
  if (window.GamePerf) return;
  var PICKED = "neekoras-graphics";       // the player's own choice
  var AUTO = "neekoras-graphics-auto";    // where the frame-rate check left it
  var ORDER = ["low", "smooth", "sharp"];  // stored names; shown as Low / Medium / High
  var LABEL = { low: "Low", smooth: "Medium", sharp: "High" };
  var realRatio = window.devicePixelRatio || 1;
  var nav = navigator;
  var cores = nav.hardwareConcurrency || 8, memory = nav.deviceMemory || 8;
  // Does this browser draw with the graphics chip, or in software on the processor?
  var renderer = "unknown";   // the graphics chip's name, also used by problem reports
  var software = (function () {
    try {
      var gl = document.createElement("canvas").getContext("webgl");
      if (!gl) { renderer = "no WebGL"; return false; }
      var info = gl.getExtension("WEBGL_debug_renderer_info");
      renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
    } catch (e) { return false; }
  })();
  var start = software || /CrOS/.test(nav.userAgent) || cores <= 2 || memory <= 2 ? "low" : cores <= 4 || memory <= 4 ? "smooth" : "sharp";

  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  var picked = ORDER.indexOf(read(PICKED)) >= 0 ? read(PICKED) : null;
  var auto = ORDER.indexOf(read(AUTO)) >= 0 ? read(AUTO) : null;
  // the frame-rate check only ever steps down, so it never starts above the device's own start
  if (auto && ORDER.indexOf(auto) > ORDER.indexOf(start)) auto = null;
  var mode = picked || auto || start;

  function ratio() {
    var w = window.innerWidth || 1280, h = window.innerHeight || 720;
    if (mode === "low") return software ? Math.min(realRatio, 1, 640 / w, 360 / h) : Math.min(realRatio, 1, 960 / w, 540 / h);
    if (mode === "smooth") return Math.min(realRatio, 1, 1280 / w, 720 / h);
    return Math.min(realRatio, Math.max(1, 1920 / w));
  }

  // For games that read the browser's own ratio.
  try {
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: ratio });
  } catch (e) { /* some browsers do not allow it; the games then draw at the screen's ratio */ }

  // Ask for the faster graphics chip on laptops that have two.
  var getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (/webgl/.test(type)) attrs = Object.assign({}, attrs, { powerPreference: "high-performance" });
    return getContext.call(this, type, attrs);
  };

  var modules = [];
  function apply() {
    var r = ratio();
    modules.forEach(function (m) { if ("devicePixelRatio" in m) m.devicePixelRatio = r; });
    window.dispatchEvent(new Event("resize"));
  }
  window.addEventListener("resize", function () {
    var r = ratio();
    modules.forEach(function (m) { if ("devicePixelRatio" in m && m.devicePixelRatio !== r) m.devicePixelRatio = r; });
  });

  function setMode(m, byPlayer) {
    if (ORDER.indexOf(m) < 0) return;
    mode = m;
    if (byPlayer) { picked = m; write(PICKED, m); } else write(AUTO, m);
    apply();
    render();
  }

  // ---- frame-rate check: step down while the game keeps running under 30 frames a second ----
  var watching = false;
  function watch() {
    if (watching) return;
    watching = true;
    var frames = 0, since = 0, slowWindows = 0, settle = performance.now() + 15000; // skip the first seconds of loading
    function tick(t) {
      if (picked) return;                                  // the player chose; leave it alone
      if (document.hidden || t < settle) { frames = 0; since = t; return requestAnimationFrame(tick); }
      frames++;
      if (t - since >= 8000) {
        var fps = frames * 1000 / (t - since);
        slowWindows = fps < 30 ? slowWindows + 1 : 0;
        frames = 0; since = t;
        var i = ORDER.indexOf(mode);
        if (slowWindows >= 2 && i > 0) {
          console.info("[graphics] about " + Math.round(fps) + " fps, stepping down to " + LABEL[ORDER[i - 1]]);
          setMode(ORDER[i - 1], false);
          slowWindows = 0;
          settle = t + 4000;                               // let the new size settle before measuring again
        }
      }
      requestAnimationFrame(tick);
    }
    document.addEventListener("visibilitychange", function () { frames = 0; since = performance.now(); });
    requestAnimationFrame(tick);
  }

  // ---- the switch in the cloud save panel ----
  var box = null;
  function render() {
    if (!box) return;
    box.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.mode === mode ? "true" : "false"); });
  }
  function build(panel) {
    var style = document.createElement("style");
    style.textContent =
      "#cloudsave-panel .cs-gfx{margin-top:10px;padding-top:10px;border-top:1px solid rgba(238,242,246,.07)}" +
      "#cloudsave-panel .cs-gfx-head{font:500 13px/1.3 \"Schibsted Grotesk\",system-ui,sans-serif;color:#9aa6b4;margin-bottom:6px}" +
      "#cloudsave-panel .cs-gfx-row{display:flex;gap:6px}" +
      "#cloudsave-panel .cs-gfx-row button{flex:1}" +
      "#cloudsave-panel .cs-gfx-row button[aria-pressed=true]{background:#eef2f6;color:#050b14;border-color:#eef2f6}" +
      "#cloudsave-panel .cs-gfx-hint{font:400 12px/1.4 \"Schibsted Grotesk\",system-ui,sans-serif;color:#7f8c9c;margin-top:6px}";
    document.head.appendChild(style);
    box = document.createElement("div");
    box.className = "cs-gfx";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "Graphics");
    box.innerHTML = '<div class="cs-gfx-head">Graphics</div>' +
      '<div class="cs-gfx-row">' + ORDER.map(function (m) { return '<button type="button" data-mode="' + m + '">' + LABEL[m] + "</button>"; }).join("") + "</div>" +
      '<div class="cs-gfx-hint">Lower draws a smaller picture so slower computers keep up. It lowers itself if the game runs slowly, until you pick one.' +
      (software ? " This browser is drawing without the graphics chip, which makes games much slower. Turning on hardware acceleration in Chrome's settings (System) can fix that." : "") + '</div>';
    box.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (b) { setMode(b.dataset.mode, true); b.blur(); }
    });
    var code = panel.querySelector("#cloudsave-code");
    if (code && code.nextSibling) panel.insertBefore(box, code.nextSibling); else panel.appendChild(box);
    render();
  }
  (function find(tries) {
    var panel = document.getElementById("cloudsave-panel");
    if (panel && panel.querySelector("#cloudsave-code")) return build(panel);
    if (tries < 90) setTimeout(function () { find(tries + 1); }, 1000);
  })(0);

  window.GamePerf = {
    ratio: ratio,
    get mode() { return mode; },
    software: software,
    renderer: renderer,
    // the running game's memory in MB (for crash reports), or 0 before it starts
    heapMB: function () { var m = modules[modules.length - 1]; return m && m.HEAPU8 ? Math.round(m.HEAPU8.length / 1048576) : 0; },
    setMode: function (m) { setMode(m, true); },
    attach: function (module) {
      if (module && modules.indexOf(module) < 0) { modules.push(module); apply(); }
      watch();
    },
  };
})();
