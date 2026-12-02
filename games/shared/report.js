/*
 * "Report a problem" at the bottom of a game's cloud save panel (#cloudsave-panel, built by the game's cloud save
 * script). The player says what went wrong in a few words; it goes to the arcade's request box
 * (/games/api/requests) marked as a problem, with the game's name (the page title) and the browser it came from.
 * Silksong has its own button that also sends the game's log, so it does not load this.
 */
(function () {
  const GAME = (document.title || location.pathname).trim();
  const css = `
    #cloudsave-panel .cs-report { margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(238, 242, 246, .07); }
    #cloudsave-panel .cs-report > button { width: 100%; }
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
            body: JSON.stringify({ game: GAME, note: note, kind: "problem", info: browserInfo(), website: "" }),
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

  // The cloud save script builds its panel once the page has loaded; wait for it (up to a minute).
  (function find(tries) {
    const panel = document.getElementById("cloudsave-panel");
    if (panel) return build(panel);
    if (tries < 60) setTimeout(() => find(tries + 1), 1000);
  })(0);
})();
