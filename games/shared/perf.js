/*
 * Graphics setting for the Unity games, so slower computers keep up.
 *
 * Unity draws at window size x devicePixelRatio. "Sharp" draws at about 1x the window (Retina screens kept near
 * 1920 pixels wide, as before). "Smooth" draws at most 1280x720 and the browser scales the picture up to fill the
 * window: a little softer, much less work for the graphics chip. Slower computers start on Smooth. The choice is
 * kept per browser and can be changed in the cloud save panel while playing.
 *
 * Load this before the game starts. Pages that pass devicePixelRatio to createUnityInstance use GamePerf.ratio(),
 * and every page calls GamePerf.attach(instance.Module) once the game runs, so a change applies straight away.
 *
 *   <script src="/games/shared/perf.js?v=1"></script>
 */
(function () {
  if (window.GamePerf) return;
  var KEY = "neekoras-graphics";
  var realRatio = window.devicePixelRatio || 1;
  var nav = navigator;
  var slow = (nav.hardwareConcurrency && nav.hardwareConcurrency <= 4) ||
    (nav.deviceMemory && nav.deviceMemory <= 4) || /CrOS/.test(nav.userAgent);

  function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  var mode = saved() === "smooth" || saved() === "sharp" ? saved() : (slow ? "smooth" : "sharp");

  function ratio() {
    var w = window.innerWidth || 1280, h = window.innerHeight || 720;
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

  function setMode(m) {
    if (m !== "smooth" && m !== "sharp") return;
    mode = m;
    try { localStorage.setItem(KEY, m); } catch (e) {}
    apply();
    render();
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
      '<div class="cs-gfx-row"><button type="button" data-mode="smooth">Smooth</button><button type="button" data-mode="sharp">Sharp</button></div>' +
      '<div class="cs-gfx-hint">Smooth draws a smaller picture so slower computers keep up. Sharp is crisper but harder to run.</div>';
    box.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (b) { setMode(b.dataset.mode); b.blur(); }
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
    setMode: setMode,
    attach: function (module) { if (module && modules.indexOf(module) < 0) { modules.push(module); apply(); } },
  };
})();
