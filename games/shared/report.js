/*
 * "Report a problem" at the bottom of a game's cloud save panel (#cloudsave-panel, built by the game's cloud save
 * script). The player says what went wrong in a few words; it goes to the arcade's request box
 * (/games/api/requests) marked as a problem, with the game's name (the page title) and the browser it came from.
 * Silksong has its own button that also sends the game's log, so it does not load this.
 *
 * A game with no cloud saves has no panel to sit in. Its page loads this with data-standalone, and the script then
 * adds its own corner button and a small panel that look like the cloud save ones.
 */
(function () {
  const GAME = (document.title || location.pathname).trim();
  // ---- recent console errors, sent with every problem report ----
  // The real reason for a crash is usually printed to the console just before it, so keep the last lines.
  const LOG = [];
  function keep(level, args) {
    const text = Array.prototype.map.call(args, (a) => {
      try { return a instanceof Error ? (a.stack || a.message) : typeof a === "object" ? JSON.stringify(a) : String(a); }
      catch (e) { return String(a); }
    }).join(" ");
    LOG.push("[" + Math.round(performance.now() / 1000) + "s] " + level + " " + text.slice(0, 500));
    if (LOG.length > 40) LOG.shift();
  }
  ["error", "warn"].forEach((level) => {
    const original = console[level];
    console[level] = function () { keep(level, arguments); return original.apply(this, arguments); };
  });
  const originalLog = console.log;
  console.log = function () {
    if (/error|exception|abort|out of memory|failed/i.test(String(arguments[0]))) keep("log", arguments);
    return originalLog.apply(this, arguments);
  };
  window.addEventListener("error", (e) => keep("uncaught", [e.message + (e.filename ? " @ " + e.filename + ":" + e.lineno : "")]));
  window.addEventListener("unhandledrejection", (e) => keep("rejection", [e.reason && (e.reason.stack || e.reason.message) || String(e.reason)]));
  const logText = () => LOG.join("\n");

  // ---- Unity crashes: the site's own screen instead of Chrome's white popup ----
  // When Unity crashes it calls alert("An error occurred running the Unity content on this page..."). Instead of
  // that popup, show a screen in the site's style with Reload and Back to arcade, and send the error with the
  // recent console lines to the report inbox (once per page load). Any other alert still shows as before.
  let crashSent = false;
  const nativeAlert = window.alert;
  function crashScreen(text) {
    if (document.getElementById("cs-crash")) return;
    const reason = (text.split(/The error was:/i)[1] || text).trim().split("\n")[0].slice(0, 160);
    const box = document.createElement("div");
    box.id = "cs-crash";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-labelledby", "cs-crash-title");
    box.innerHTML =
      '<div class="cs-crash-in"><h2 id="cs-crash-title">The game stopped</h2>' +
      '<p>Something went wrong while it was running. Reloading usually gets it going again, and your saved progress is kept.</p>' +
      '<p class="cs-crash-sent">A report with the error was sent, so it can be fixed.</p>' +
      '<p class="cs-crash-why"></p>' +
      '<div class="cs-crash-row"><button type="button" class="cs-crash-reload">Reload</button><a href="/games">Back to arcade</a></div></div>';
    box.querySelector(".cs-crash-why").textContent = "Error: " + reason;
    const style = document.createElement("style");
    style.textContent =
      "#cs-crash{position:fixed;inset:0;z-index:99995;display:flex;align-items:center;justify-content:center;padding:24px;" +
      "background:rgba(5,11,20,.92);color:#eef2f6;font:400 15px/1.5 'Schibsted Grotesk',system-ui,sans-serif}" +
      "#cs-crash .cs-crash-in{max-width:440px}" +
      "#cs-crash h2{margin:0 0 10px;font:700 34px/1.05 'Schibsted Grotesk',system-ui,sans-serif;letter-spacing:-.03em}" +
      "#cs-crash p{margin:0 0 10px;color:#c9d2dc}" +
      "#cs-crash .cs-crash-sent{color:#9aa6b4;font-size:13px}" +
      "#cs-crash .cs-crash-why{color:#7f8c9c;font-size:12px;word-break:break-word}" +
      "#cs-crash .cs-crash-row{display:flex;gap:16px;align-items:center;margin-top:18px}" +
      "#cs-crash button{min-height:44px;padding:0 22px;border:0;border-radius:99px;background:#eef2f6;color:#050b14;font:500 15px/1 'Schibsted Grotesk',system-ui,sans-serif;cursor:pointer}" +
      "#cs-crash a{color:#c9d2dc;min-height:44px;display:inline-flex;align-items:center}" +
      "#cs-crash button:focus-visible,#cs-crash a:focus-visible{outline:2px solid #b7a6ff;outline-offset:2px}";
    document.head.appendChild(style);
    (document.body || document.documentElement).appendChild(box);
    box.querySelector(".cs-crash-reload").onclick = () => location.reload();
    box.querySelector(".cs-crash-reload").focus();
  }
  window.alert = function (msg) {
    const text = String(msg == null ? "" : msg);
    if (!/error occurred running the Unity content|out of memory|could not allocate/i.test(text)) return nativeAlert.apply(this, arguments);
    if (!crashSent) {
      crashSent = true;
      const P = window.GamePerf;
      // One short line saying what happened: the real error from the console just before the crash if there is
      // one, otherwise the line after "The error was:"; then memory in use, when, and where in the page's life.
      const banner = /error occurred running the Unity content/i;
      const recent = LOG.slice(-15).reverse().map((l) => l.replace(/^\[\d+s\] \w+ /, ""))
        .find((l) => !banner.test(l) && /RuntimeError|Error:|abort|out of memory|exception|failed|unreachable|out of bounds|not a function|undefined/i.test(l));
      const after = (text.split(/The error was:/i)[1] || text).trim().split("\n")[0];
      const what = (recent || after).replace(/\s+/g, " ").slice(0, 180);
      const heap = P && P.heapMB ? P.heapMB() : 0;
      const phase = document.getElementById("gl-loader") ? "while loading" : "while playing";
      const secs = Math.round(performance.now() / 1000);
      const summary = "Crash: " + what + " | " + phase + ", " + secs + " s after opening" + (heap ? " | game memory " + heap + " MB" : "");
      const device = browserInfo() + ", memory " + (navigator.deviceMemory || "?") + " GB" +
        (P ? ", graphics " + P.mode + (P.software ? " (software drawing)" : "") + ", chip " + String(P.renderer || "unknown").slice(0, 60) : "");
      try {
        fetch("/games/api/requests", {
          method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ game: GAME, kind: "problem", website: "", note: summary.slice(0, 400), info: device.slice(0, 200),
            log: ("Unity said:\n" + text + "\n\nRecent console:\n" + logText()).slice(0, 7900) }),
        }).catch(() => {});
      } catch (e) {}
    }
    crashScreen(text);
  };
  // Typing in a text box here (the report form, the save code box). The game engines listen for keys on the
  // whole window and block them, so the box never got the letters. This runs before any game starts, so its
  // listener comes first: a key aimed at a text box in the panel goes to that box and the game never sees it.
  // Keys anywhere else still reach the game as before.
  const typingHere = (t) => t && t.closest && (t.matches("input, textarea, [contenteditable]") &&
    t.closest("#cloudsave-panel, .cs-report"));
  // Unity also keeps pulling focus back to the game (its _focusUnityCanvas), which ended typing after a letter or
  // two. While a text box in the panel has focus, other elements cannot take it; once the box closes, they can.
  const realFocus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function () {
    const active = document.activeElement;
    if (active && active !== this && typingHere(active) && !(this.closest && this.closest("#cloudsave-panel, .cs-report"))) return;
    return realFocus.apply(this, arguments);
  };
  ["keydown", "keypress", "keyup"].forEach((type) => {
    window.addEventListener(type, (e) => {
      if (!typingHere(e.target)) return;
      e.stopImmediatePropagation();
      // stopping it here also skips the form's own Escape handler, so cancel from here
      if (type === "keydown" && e.key === "Escape") {
        const cancel = e.target.closest(".cs-report") && e.target.closest(".cs-report").querySelector(".cs-report-cancel");
        if (cancel) cancel.click();
      }
    }, true);
  });
  const STANDALONE = !!(document.currentScript && document.currentScript.hasAttribute("data-standalone"));
  const ICON_FLAG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528"/></svg>';
  // The same button and panel look as the cloud save scripts, for pages that load none of them.
  const baseCss = `
    #cloudsave-btn { position: fixed; right: 14px; bottom: 14px; z-index: 99990;
      width: 44px; height: 44px; padding: 0; margin: 0; border-radius: 13px;
      border: 1px solid rgba(238, 242, 246, .10); background: rgba(10, 19, 32, .82);
      -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
      color: #c9d2dc; cursor: pointer; display: flex; align-items: center; justify-content: center;
      box-shadow: 0 6px 20px rgba(0, 0, 0, .35);
      transition: background .15s ease, color .15s ease, border-color .15s ease, transform .15s ease; }
    #cloudsave-btn:hover { background: rgba(23, 34, 47, .95); color: #eef2f6; border-color: rgba(238, 242, 246, .18); transform: translateY(-1px); }
    #cloudsave-btn:active { transform: scale(.95); }
    #cloudsave-btn svg { width: 20px; height: 20px; }
    #cloudsave-panel { position: fixed; right: 14px; bottom: 64px; z-index: 99991;
      width: 288px; max-width: calc(100vw - 28px); max-height: min(72vh, 560px); overflow: auto; overscroll-behavior: contain;
      border-radius: 14px; background: rgba(9, 17, 28, .97);
      -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
      color: #eef2f6; border: 1px solid rgba(238, 242, 246, .09);
      box-shadow: 0 18px 50px rgba(0, 0, 0, .5), 0 2px 6px rgba(0, 0, 0, .3);
      font: 400 13px/1.45 "Schibsted Grotesk", system-ui, sans-serif; text-align: left; letter-spacing: normal;
      padding: 2px 12px 12px; display: none; transform-origin: bottom right;
      animation: cs-in .18s cubic-bezier(.2, .8, .2, 1); }
    @keyframes cs-in { from { opacity: 0; transform: translateY(6px) scale(.98); } to { opacity: 1; transform: none; } }
    #cloudsave-panel * { box-sizing: border-box; text-align: left; }
    #cloudsave-panel .cs-home { display: inline-flex; align-items: center; min-height: 34px; color: #7f8c9c; text-decoration: none;
      font: 500 13px/1 "Schibsted Grotesk", system-ui, sans-serif; transition: color .15s ease; }
    #cloudsave-panel .cs-home:hover { color: #eef2f6; }
    #cloudsave-panel h3 { margin: 0 0 2px; padding: 0; font: 700 15px/1.2 "Schibsted Grotesk", system-ui, sans-serif;
      letter-spacing: -.01em; color: #eef2f6; text-transform: none; }
    #cloudsave-panel .cs-status { color: #9aa6b4; font-size: 12px; margin: 0; }
    #cloudsave-panel button { -webkit-appearance: none; appearance: none; margin: 0; min-height: 32px; padding: 0 12px;
      border: 1px solid rgba(238, 242, 246, .10); border-radius: 8px; background: rgba(238, 242, 246, .04); color: #eef2f6;
      font: 500 12px/1 "Schibsted Grotesk", system-ui, sans-serif; letter-spacing: normal; text-transform: none; white-space: nowrap; text-align: center;
      cursor: pointer; box-shadow: none; transition: background .15s ease, border-color .15s ease, transform .1s ease; }
    #cloudsave-panel button:hover { background: rgba(238, 242, 246, .09); border-color: rgba(238, 242, 246, .18); }
    #cloudsave-panel button:active { transform: scale(.97); }
    #cloudsave-btn:focus-visible, #cloudsave-panel button:focus-visible, #cloudsave-panel a:focus-visible { outline: 2px solid #b7a6ff; outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) {
      #cloudsave-panel { animation: none; }
      #cloudsave-btn, #cloudsave-panel button { transition: none; }
    }
  `;
  const css = `
    #cloudsave-panel .cs-report { margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(238, 242, 246, .07); }
    #cloudsave-panel .cs-report > button { width: 100%; color: #ff9c9c; background: rgba(255, 72, 72, .17); border-color: rgba(255, 92, 92, .45); }
    #cloudsave-panel .cs-report > button:hover { color: #fff0f0; background: rgba(240, 62, 62, .55); border-color: rgba(255, 110, 110, .9); }
    #cloudsave-btn.cs-report-btn { color: #ffa3a3; background: rgba(46, 14, 18, .88); border-color: rgba(255, 92, 92, .38); }
    #cloudsave-btn.cs-report-btn:hover { color: #ffd0d0; background: rgba(92, 20, 26, .95); border-color: rgba(255, 92, 92, .75); }
    #cloudsave-panel .cs-report form { display: grid; gap: 8px; }
    #cloudsave-panel .cs-report label { font: 500 13px/1.3 "Schibsted Grotesk", system-ui, sans-serif; color: #9aa6b4; }
    #cloudsave-panel .cs-report textarea { width: 100%; min-height: 72px; resize: vertical; margin: 0; padding: 9px 10px;
      border: 1px solid rgba(238, 242, 246, .12); border-radius: 9px; background: rgba(5, 11, 20, .6); color: #eef2f6;
      font: 400 13px/1.4 "Schibsted Grotesk", system-ui, sans-serif; }
    #cloudsave-panel .cs-report textarea::placeholder { color: #74818f; }
    #cloudsave-panel .cs-report textarea:focus-visible { outline: 2px solid #b7a6ff; outline-offset: 1px; border-color: transparent; }
    #cloudsave-panel .cs-report .cs-report-row { display: flex; gap: 6px; }
    #cloudsave-panel .cs-report .cs-report-row button { flex: 1; }
    #cloudsave-panel .cs-report .cs-report-msg { font: 400 12.5px/1.35 "Schibsted Grotesk", system-ui, sans-serif; color: #9aa6b4; min-height: 1em; }
    #cloudsave-panel .cs-report .cs-report-msg.err { color: #ff8a5c; }
  `;

  function browserInfo() {
    const ua = navigator.userAgent;
    const browser = (ua.match(/(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/) || [])[0] || "";
    const name = browser.replace(/^Edg/, "Edge").replace(/^OPR/, "Opera").replace(/^Version/, "Safari");
    const os = /CrOS/.test(ua) ? "ChromeOS" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? (/Mobile/.test(ua) ? "iOS" : "Mac")
      : /Android/.test(ua) ? "Android" : /Linux/.test(ua) ? "Linux" : "unknown OS";
    return (name || "unknown browser") + " on " + os + ", screen " + screen.width + "x" + screen.height + ", " + location.pathname;
  }

  function build(panel) {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    const box = document.createElement("div");
    box.className = "cs-report";
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = "Report a problem";
    box.appendChild(open);
    panel.appendChild(box);

    open.onclick = () => {
      open.hidden = true;
      const form = document.createElement("form");
      form.innerHTML =
        '<label for="cs-report-text">What went wrong?</label>' +
        '<textarea id="cs-report-text" maxlength="400" placeholder="What you were doing and what happened"></textarea>' +
        '<div class="cs-report-row"><button type="submit">Send report</button><button type="button" class="cs-report-cancel">Cancel</button></div>' +
        '<div class="cs-report-msg" role="status" aria-live="polite"></div>';
      box.appendChild(form);
      const text = form.querySelector("textarea"), msg = form.querySelector(".cs-report-msg"), send = form.querySelector('[type="submit"]');
      // the panel scrolls; bring the whole form (with its Send button) into view
      text.focus({ preventScroll: true });
      form.scrollIntoView({ block: "nearest" });
      const close = () => { form.remove(); open.hidden = false; open.focus(); };
      form.querySelector(".cs-report-cancel").onclick = close;
      // keys typed here belong to the form, not to the game underneath
      form.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") close(); });
      form.addEventListener("keyup", (e) => e.stopPropagation());
      form.addEventListener("keypress", (e) => e.stopPropagation());
      form.onsubmit = async (e) => {
        e.preventDefault();
        const note = text.value.trim();
        if (note.length < 3) { msg.className = "cs-report-msg err"; msg.textContent = "Write a few words about what went wrong first."; text.focus(); return; }
        send.disabled = true;
        msg.className = "cs-report-msg";
        msg.textContent = "Sending…";
        try {
          const r = await fetch("/games/api/requests", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ game: GAME, note: note, kind: "problem", info: browserInfo(), log: logText().slice(0, 7900), website: "" }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d.error || "The report did not send. Try again.");
          form.innerHTML = '<div class="cs-report-msg" role="status">Report sent. Thanks for letting me know.</div>';
          setTimeout(() => { form.remove(); open.hidden = false; }, 4000);
        } catch (err) {
          send.disabled = false;
          msg.className = "cs-report-msg err";
          msg.textContent = err && err.message && !/fetch/i.test(err.message) ? err.message : "The report did not send. Check your connection and try again.";
        }
      };
    };
  }

  // A page with no cloud saves: its own corner button and panel, holding only the report form.
  function buildStandalone() {
    if (document.getElementById("cloudsave-panel")) return build(document.getElementById("cloudsave-panel"));
    const style = document.createElement("style");
    style.textContent = baseCss;
    document.head.appendChild(style);
    if (!document.querySelector('link[href^="/fonts/site.css"]')) {
      const fonts = document.createElement("link");
      fonts.rel = "stylesheet"; fonts.href = "/fonts/site.css";
      document.head.appendChild(fonts);
    }
    const btn = document.createElement("button");
    btn.id = "cloudsave-btn";
    btn.type = "button";
    btn.className = "cs-report-btn";
    btn.title = "Report a problem";
    btn.setAttribute("aria-label", "Report a problem");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = ICON_FLAG;
    const panel = document.createElement("div");
    panel.id = "cloudsave-panel";
    panel.innerHTML = '<a class="cs-home" href="/games">← Arcade</a><h3>Something not working?</h3>' +
      '<div class="cs-status">Tell me what went wrong and I will look into it.</div>';
    let isOpen = false;
    const setPanel = (open) => {
      isOpen = open;
      panel.style.display = open ? "block" : "none";
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      // the form is all this panel holds, so open it straight away
      const start = panel.querySelector(".cs-report > button");
      if (open && start && !start.hidden) start.click();
    };
    btn.onclick = () => { setPanel(!isOpen); btn.blur(); };
    document.addEventListener("click", (e) => {
      if (isOpen && !panel.contains(e.target) && !btn.contains(e.target)) setPanel(false);
    }, true);
    document.addEventListener("keydown", (e) => { if (isOpen && e.key === "Escape" && !panel.querySelector("form")) setPanel(false); });
    document.body.append(btn, panel);
    build(panel);
  }
  if (STANDALONE) {
    if (document.body) buildStandalone(); else document.addEventListener("DOMContentLoaded", buildStandalone);
    return;
  }

  // The cloud save script builds its panel once the page has loaded; wait for it (up to a minute).
  (function find(tries) {
    const panel = document.getElementById("cloudsave-panel");
    if (panel) return build(panel);
    if (tries < 60) setTimeout(() => find(tries + 1), 1000);
  })(0);
})();
