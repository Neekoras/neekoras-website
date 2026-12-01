/*
 * Cloud saves for Stardew Valley (degloved-net .NET WebAssembly port) on neekoras.com.
 *
 * The game keeps its save folder as one tar archive, "Saves.tar", in this site's Origin Private File System, and
 * its settings as "DevicePreferences.tar" next to it. We check the archive's modified time every few seconds and
 * upload both files as a snapshot (a STORE zip, same format as the other games) to /games/stardew/api/ (the server
 * keeps the newest 10 per save code, plus hourly ones for a day and daily ones for two weeks). Settings alone never
 * trigger an upload. Restore writes the files back into OPFS and reloads, so the game reads them on startup.
 */
(function () {
  // Lucide icons (lucide.dev): the cloud on the button and toasts, the check on save toasts.
  const ICON_CLOUD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>';
  const ICON_CHECK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const ICON_DOWNLOAD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>';
  const API = "https://neekoras.com/games/stardew/api";
  const POLL_MS = 30000; // full check; the quick modified-time check below is the real trigger
  const DEBOUNCE_MS = 1500;

  // ---- anonymous per-browser identity ----
  // One save code is shared by every game on neekoras.com (they share this origin's storage).
  const SHARED_KEY = "neekoras-save-code";
  const CODE_FILE_KEY = "neekoras-save-code-file"; // "pending" until the code file has been downloaded
  const LASTHASH_KEY = "stardew-cloud-lasthash";
  const OWN_KEY = "stardew-cloud-uid";
  const GAME_KEYS = ["hollow-knight-cloud-uid", "celeste-cloud-uid", "pokerogue-cloud-uid", "clustertruck-cloud-uid", "omori-cloud-uid", "ultrakill-cloud-uid", "cuphead-cloud-uid", "undertale-cloud-uid", "silksong-cloud-uid", "stardew-cloud-uid"];
  const isCode = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
  let OWN = null;
  function userId() {
    try {
      OWN = localStorage.getItem(OWN_KEY);
      let id = localStorage.getItem(SHARED_KEY);
      if (!isCode(id)) {
        id = GAME_KEYS.map((k) => localStorage.getItem(k)).find(isCode);
        if (!id) id = crypto.randomUUID();
        localStorage.setItem(SHARED_KEY, id);
      }
      return id;
    } catch {
      return null; // storage blocked: cloud saves off
    }
  }
  let UID = userId();
  if (!UID) return;
  let viewUID = UID; // whose snapshots the panel is showing (own by default)

  // If this game had its own code, copy its saves to the shared code. The server only does that
  // when the shared code has no saves for this game yet; otherwise it marks the newest one kept,
  // so this browser's local game can never push it out.
  const migrated = (async () => {
    try {
      if (!isCode(OWN) || OWN === UID) { localStorage.setItem(OWN_KEY, UID); return; }
      const resp = await fetch(`${API}/saves/adopt?u=${UID}&from=${OWN}`, { method: "POST" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const r = await resp.json();
      localStorage.setItem(OWN_KEY, UID);
      if (r.copied) console.info("[cloudsave] copied", r.copied, "saves to your shared save code");
      if (r.existing) {
        setTimeout(() => toast("Now using the save code from your other games. Click the cloud button to restore a save here.", { icon: ICON_CLOUD, ms: 9000 }), 7500);
      }
    } catch (e) {
      console.warn("[cloudsave] could not move saves to the shared code:", e);
    }
  })();

  // ---- minimal STORE-only zip writer (CRC32 + local/central headers) ----
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function dosDateTime(d) {
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time, date };
  }
  function buildZip(files) {
    // files: [{name: string, data: Uint8Array}]
    const enc = new TextEncoder();
    const { time, date } = dosDateTime(new Date());
    const localParts = [], centralParts = [];
    let offset = 0;
    for (const f of files) {
      const nameB = enc.encode(f.name);
      const crc = crc32(f.data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0, true);
      lh.setUint16(8, 0, true);
      lh.setUint16(10, time, true);
      lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, f.data.length, true);
      lh.setUint32(22, f.data.length, true);
      lh.setUint16(26, nameB.length, true);
      lh.setUint16(28, 0, true);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, time, true);
      ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, f.data.length, true);
      ch.setUint32(24, f.data.length, true);
      ch.setUint16(28, nameB.length, true);
      ch.setUint32(42, offset, true);
      localParts.push(new Uint8Array(lh.buffer), nameB, f.data);
      centralParts.push(new Uint8Array(ch.buffer), nameB);
      offset += 30 + nameB.length + f.data.length;
    }
    const centralSize = centralParts.reduce((a, p) => a + p.length, 0);
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, files.length, true);
    eocd.setUint16(10, files.length, true);
    eocd.setUint32(12, centralSize, true);
    eocd.setUint32(16, offset, true);
    const all = [...localParts, ...centralParts, new Uint8Array(eocd.buffer)];
    const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
    let pos = 0;
    for (const p of all) { out.set(p, pos); pos += p.length; }
    return out;
  }
  function parseZip(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const dec = new TextDecoder();
    const files = [];
    let pos = 0;
    while (pos + 4 <= buf.length && dv.getUint32(pos, true) === 0x04034b50) {
      const method = dv.getUint16(pos + 8, true);
      const csize = dv.getUint32(pos + 18, true);
      const nameLen = dv.getUint16(pos + 26, true);
      const extraLen = dv.getUint16(pos + 28, true);
      const name = dec.decode(buf.subarray(pos + 30, pos + 30 + nameLen));
      const dataStart = pos + 30 + nameLen + extraLen;
      if (method !== 0) throw new Error("unsupported zip entry (not STORE): " + name);
      files.push({ name, data: buf.subarray(dataStart, dataStart + csize) });
      pos = dataStart + csize;
    }
    if (!files.length) throw new Error("no entries found");
    return files;
  }
  // Same zip, but entries are deflated (method 8) when the browser has CompressionStream. A Stardew save
  // folder is XML that shrinks about 10x, and the server refuses bodies over 25 MB, which a few farms
  // with their _old backups can pass as STORE.
  async function streamThrough(data, stream) {
    return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
  }
  async function packZip(files) {
    if (typeof CompressionStream === "undefined") return buildZip(files);
    const zip = buildZip(await Promise.all(files.map(async (f) =>
      ({ name: f.name, data: await streamThrough(f.data, new CompressionStream("deflate-raw")) }))));
    // buildZip wrote STORE headers for the compressed bytes: fix method, CRC and uncompressed size
    const dv = new DataView(zip.buffer);
    let pos = 0;
    const cdStart = dv.getUint32(zip.length - 6, true);
    let cd = cdStart;
    for (const f of files) {
      const crc = crc32(f.data);
      const nameLen = dv.getUint16(pos + 26, true), csize = dv.getUint32(pos + 18, true);
      dv.setUint16(pos + 8, 8, true); dv.setUint32(pos + 14, crc, true); dv.setUint32(pos + 22, f.data.length, true);
      dv.setUint16(cd + 10, 8, true); dv.setUint32(cd + 16, crc, true); dv.setUint32(cd + 24, f.data.length, true);
      pos += 30 + nameLen + csize;
      cd += 46 + dv.getUint16(cd + 28, true);
    }
    return zip;
  }
  async function unpackZip(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const out = [];
    let pos = 0;
    while (pos + 4 <= buf.length && dv.getUint32(pos, true) === 0x04034b50) {
      const method = dv.getUint16(pos + 8, true), crc = dv.getUint32(pos + 14, true);
      const csize = dv.getUint32(pos + 18, true), usize = dv.getUint32(pos + 22, true);
      const nameLen = dv.getUint16(pos + 26, true), extraLen = dv.getUint16(pos + 28, true);
      const name = new TextDecoder().decode(buf.subarray(pos + 30, pos + 30 + nameLen));
      const start = pos + 30 + nameLen + extraLen;
      let data = buf.subarray(start, start + csize);
      if (method === 8) data = await streamThrough(data, new DecompressionStream("deflate-raw"));
      else if (method !== 0) throw new Error("unsupported zip entry: " + name);
      if (data.length !== usize || crc32(data) !== crc) throw new Error("the snapshot is damaged (" + name + ")");
      out.push({ name, data });
      pos = start + csize;
    }
    if (!out.length) throw new Error("no entries found");
    return out;
  }

  // ---- reading/writing the game's save files in OPFS ----
  const SAVE_FILES = ["Saves.tar", "DevicePreferences.tar"];
  const isPrefs = (name) => name === "DevicePreferences.tar";
  const isSaveKey = (name) => SAVE_FILES.includes(name);
  // Walk the headers (checksums, sizes) to the end marker. Only looking for trailing zero blocks also
  // accepts a tar cut off inside a run of zero data, which the page's loader would then refuse.
  function tarValid(b) {
    const oct = (o, l) => { let s = ""; for (let i = o; i < o + l && b[i]; i++) s += String.fromCharCode(b[i]); s = s.trim(); return /^[0-7]+$/.test(s) ? parseInt(s, 8) : -1; };
    let p = 0;
    while (p + 512 <= b.length) {
      let zero = true, sum = 0;
      for (let i = p; i < p + 512; i++) { if (b[i]) zero = false; sum += i - p >= 148 && i - p < 156 ? 32 : b[i]; }
      if (zero) { for (let i = p; i < b.length; i++) if (b[i]) return false; return true; }
      if (oct(p + 148, 8) !== sum) return false;
      const size = oct(p + 124, 12);
      if (size < 0) return false;
      p += 512 + Math.ceil(size / 512) * 512;
    }
    return false;
  }
  const tarComplete = tarValid;
  // at least one real file in the save folder (not just empty directories)
  function tarHasFile(b) {
    for (let p = 0; p + 512 <= b.length; ) {
      const h = b.subarray(p, p + 512);
      if (h.every((v) => v === 0)) return false;
      const size = parseInt(new TextDecoder().decode(h.subarray(124, 136)).replace(/\0.*$/, "").trim() || "0", 8) || 0;
      if ((h[156] === 0 || h[156] === 48) && size > 0) return true;
      p += 512 + Math.ceil(size / 512) * 512;
    }
    return false;
  }
  function hasProgress(files) {
    return files.some((f) => f.name === "Saves.tar" && tarHasFile(f.data));
  }
  let opfsRoot = null;
  async function root() {
    if (!opfsRoot) opfsRoot = await navigator.storage.getDirectory();
    return opfsRoot;
  }
  async function saveStamp() {
    try { const f = await (await (await root()).getFileHandle("Saves.tar")).getFile(); return f.lastModified + ":" + f.size; }
    catch { return ""; }
  }
  async function readSaveFiles() {
    const out = [];
    let dir;
    try { dir = await root(); } catch { return out; }
    for (const name of SAVE_FILES) {
      try {
        const data = new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer());
        if (!tarComplete(data)) { if (name === "Saves.tar") return []; continue; } // mid-write: try again later
        out.push({ name, data });
      } catch (e) {
        // Chrome throws NotReadableError when the game replaces Saves.tar while we read it. Skipping it would
        // make a settings-only snapshot; give up this round instead and read again on the next check.
        if (name === "Saves.tar" && e && e.name !== "NotFoundError") return [];
      }
    }
    return out;
  }
  async function writeSaveFiles(files) {
    const dir = await root();
    for (const f of files) {
      if (!isSaveKey(f.name) || !tarComplete(f.data)) throw new Error("the snapshot is damaged");
      const w = await (await dir.getFileHandle(f.name, { create: true })).createWritable();
      await w.write(f.data);
      await w.close();
    }
    // a snapshot without settings keeps this browser's settings
  }

  function rawBytes(files) {
    const total = files.reduce((a, f) => a + f.name.length + 1 + f.data.length + 1, 0);
    const buf = new Uint8Array(total);
    const enc = new TextEncoder();
    let pos = 0;
    for (const f of files.slice().sort((a, b) => a.name.localeCompare(b.name))) {
      const nb = enc.encode(f.name);
      buf.set(nb, pos); pos += nb.length; buf[pos++] = 0;
      buf.set(f.data, pos); pos += f.data.length; buf[pos++] = 10;
    }
    return buf;
  }
  // only the save folder counts as a change: the game rewrites DevicePreferences.tar (new tar times) on every boot
  async function hashFiles(files) {
    const digest = await crypto.subtle.digest("SHA-256", rawBytes(files.filter((f) => f.name === "Saves.tar")));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ---- upload with change detection + debounce ----
  let uploadTimer = null;
  let timerPending = false;   // an upload is scheduled (debounce or retry back-off)
  let uploading = false;
  let uploadQueued = false;
  let manualQueued = false;
  let failStreak = 0, retryAfter = 0;      // back off while the server keeps failing
  let uploadDeadline = 0;
  let lastCheck = Date.now();
  let lastSyncSeen = 0;
  let lastUploadAt = 0;
  let lastResult = "";
  let statusEl = null;
  function setStatus(text) { if (statusEl) statusEl.textContent = text; }

  async function uploadSnapshot(manual) {
    if (window.svSecondTab) return;   // the tab running the game does the uploads
    if (uploading) { if (manual) manualQueued = true; else uploadQueued = true; return; }
    if (!manual && Date.now() < retryAfter) {
      clearTimeout(uploadTimer);
      timerPending = true;
      uploadTimer = setTimeout(() => { timerPending = false; uploadSnapshot(); }, retryAfter - Date.now() + 100);
      return;
    }
    uploading = true;
    try {
      await migrated;
      const files = await readSaveFiles();
      // settings alone are not a save: a manual upload of just DevicePreferences.tar would sit in the
      // list as a "manual save" that Restore then refuses
      if (!files.length || (manual && !hasProgress(files))) {
        if (manual) alert("No save to upload yet. Play until the end of your first day so the game saves, then try again.");
        return;
      }
      const hash = await hashFiles(files);
      if (!manual && !hasProgress(files)) {
        lastCheck = Date.now();
        setStatus("cloud: waiting for your first save");
        return;
      }
      if (!manual && localStorage.getItem(LASTHASH_KEY) === hash) {
        lastCheck = Date.now();
        lastResult = "unchanged";
        setStatus("cloud: up to date");
        updateSyncInfo();
        return;
      }
      const zip = await packZip(files);
      const resp = await fetch(`${API}/saves?u=${UID}${manual ? "&kind=manual" : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: zip,
      });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      localStorage.setItem(LASTHASH_KEY, hash);
      // Ask the browser not to clear this site's storage (the saves and the save code) when the
      // device runs low on space. Only asked once there is progress worth keeping.
      try { navigator.storage.persist().catch(() => {}); } catch {}
      lastCheck = Date.now();
      lastUploadAt = Date.now();
      lastSyncSeen = Date.now();
      lastResult = "uploaded";
      failStreak = 0; retryAfter = 0;
      const at = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      setStatus("cloud: saved " + at);
      toast((manual ? "Saved to cloud · " : "Game saved to cloud · ") + at);
      pulseButton();
      console.info("[cloudsave] uploaded snapshot,", zip.length, "bytes");
      if (panelOpen) refreshList();
    } catch (e) {
      setStatus("cloud: save failed");
      failStreak++;
      retryAfter = Date.now() + Math.min(30000 * 2 ** failStreak, 10 * 60 * 1000);
      console.warn("[cloudsave] upload failed:", e);
    } finally {
      uploading = false;
      uploadDeadline = 0;
      if (manualQueued) { manualQueued = false; uploadSnapshot(true); }
      else if (uploadQueued) { uploadQueued = false; scheduleUpload(); }
    }
  }
  function scheduleUpload() {
    const now = Date.now();
    if (!uploadDeadline) uploadDeadline = now + 30000;
    clearTimeout(uploadTimer);
    timerPending = true;
    uploadTimer = setTimeout(() => { timerPending = false; uploadSnapshot(); }, Math.max(250, Math.min(DEBOUNCE_MS, uploadDeadline - now)));
  }

  // Before a reload: resolves once no upload is running or waiting. With flush, a
  // debounced upload starts now. A retry held back after server errors is not waited for (the save is local anyway).
  window.CloudSave = {
    whenIdle(flush) {
      const backingOff = () => Date.now() < retryAfter;
      if (flush && timerPending && !uploading && !backingOff()) { clearTimeout(uploadTimer); timerPending = false; uploadSnapshot(); }
      return new Promise((resolve) => {
        const check = () => {
          if (uploading || manualQueued || ((uploadQueued || timerPending) && !backingOff())) return setTimeout(check, 200);
          resolve(lastResult);
        };
        check();
      });
    },
  };

  function ago(t) {
    if (!t) return "never";
    const sec = Math.round((Date.now() - t) / 1000);
    return sec < 5 ? "just now" : sec < 60 ? sec + "s ago" : sec < 3600 ? Math.round(sec / 60) + " min ago" : Math.round(sec / 3600) + "h ago";
  }
  function updateSyncInfo() {
    const el = document.getElementById("cloudsave-sync");
    if (!el) return;
    let txt = "game save detected: " + ago(lastSyncSeen) + " · upload: " + ago(lastUploadAt);
    if (lastResult === "unchanged") txt += " (latest matched cloud copy)";
    el.textContent = txt;
  }

  // ---- notice the game's own saves: Saves.tar gets a new modified time ----
  let restoring = false;
  let lastStamp = null;
  setInterval(async () => {
    if (restoring || window.svSecondTab) return;
    const st = await saveStamp();
    if (lastStamp !== null && st && st !== lastStamp) {
      lastSyncSeen = Date.now();
      setStatus("cloud: game saved, uploading");
      scheduleUpload();
    }
    lastStamp = st;
  }, 3000);

  // ---- slow fallback check, and the first look at page load ----
  let lastSeenHash = null;
  async function pollTick() {
    if (uploading) return;
    try {
      const files = await readSaveFiles();
      if (!files.length) { setStatus("cloud: waiting for your first save"); return; }
      const hash = await hashFiles(files);
      if (hash !== lastSeenHash) {
        lastSeenHash = hash;
        scheduleUpload();
      } else if (statusEl && /^cloud: waiting/.test(statusEl.textContent)) {
        setStatus("cloud: ready");
      }
    } catch (e) {
      console.warn("[cloudsave] poll failed:", e);
    }
  }
  setInterval(pollTick, POLL_MS);
  pollTick();

  // The game only logs a failed OPFS save to the console (full disk, private window, a browser without
  // createWritable), so the player would believe the day was saved. Say it once. (Cloud upload reads the same
  // OPFS file, so it cannot rescue that save.)
  let warnedWrite = false;
  setInterval(() => {
    const err = globalThis._stardewOpfsLastError;
    if (!err || warnedWrite) return;
    warnedWrite = true;
    setStatus("cloud: this browser could not save the game");
    toast("This browser could not store your save (" + (/quota/i.test(err) ? "its storage is full" : "storage is unavailable") +
      "), so today's progress will be lost when the tab closes.", { icon: "&#9888;", ms: 12000 });
  }, 5000);

  // ---- watchdog: if nothing was uploaded for 8 minutes despite a live save, save now ----
  const WATCHDOG_MS = 8 * 60 * 1000;
  setInterval(() => {
    if (uploading || Date.now() - lastCheck < WATCHDOG_MS) return;
    uploadSnapshot();
  }, 30000);

  // ---- restore ----
  async function restore(name) {
    if (window.svSecondTab) { alert("The game is running in another tab. Restore from that tab, so it cannot save over the restored farm."); return; }
    if (!confirm("Replace the current save with this cloud snapshot? The page will reload.")) return;
    const resp = await fetch(`${API}/saves/${name}?u=${viewUID}`);
    if (!resp.ok) { alert("Could not fetch snapshot (HTTP " + resp.status + ")"); return; }
    const files = (await unpackZip(new Uint8Array(await resp.arrayBuffer()))).filter((f) => isSaveKey(f.name));
    if (!hasProgress(files)) { alert("That snapshot has no game save in it."); return; }
    restoring = true;
    // stop the game first so it cannot write its own save over the restored one before the reload
    try { window.svRuntime?.Module?.pauseMainLoop(); } catch {}
    try {
      // A save the game finished just before the pause can still be queued in its OPFS write chain
      // (native.js _stardewOpfsWriteQueue). Let it land first, or it replaces the restored Saves.tar.
      for (;;) {
        const q = globalThis._stardewOpfsWriteQueue;
        if (!q) break;
        await q.catch(() => {});
        if (q === globalThis._stardewOpfsWriteQueue) break;   // nothing new was queued meanwhile
      }
      await writeSaveFiles(files);
      localStorage.setItem(LASTHASH_KEY, await hashFiles(await readSaveFiles()));
      sessionStorage.setItem("stardew-restored", "1");
    } catch (e) {
      restoring = false;
      try { window.svRuntime?.Module?.resumeMainLoop(); } catch {}
      alert("The cloud save could not be restored: " + e.message);
      return;
    }
    location.reload();
  }
  try {
    if (sessionStorage.getItem("stardew-restored")) {
      sessionStorage.removeItem("stardew-restored");
      setTimeout(() => toast("Save restored from the cloud", { icon: ICON_CLOUD, ms: 5000 }), 2500);
    }
  } catch {}

  // ---- toast + button pulse ----
  let toastTimer = null;
  function toast(text, opts) {
    opts = opts || {};
    let el = document.getElementById("cloudsave-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "cloudsave-toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.innerHTML = '<span class="cs-check">' + (opts.icon || ICON_CHECK) + '</span> ' + text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), opts.ms || 3500);
  }
  function pulseButton() {
    const b = document.getElementById("cloudsave-btn");
    if (!b) return;
    b.classList.remove("saved-pulse");
    void b.offsetWidth;
    b.classList.add("saved-pulse");
  }

  // ---- tiny UI: cloud button + panel (same look as the other games) ----
  let panelOpen = false;
  const css = `
    /* Game pages often center text or restyle buttons globally, so the panel sets its own type and resets. */
    #cloudsave-btn { position: fixed; left: 14px; bottom: 14px; z-index: 99990;
      width: 44px; height: 44px; padding: 0; margin: 0; border-radius: 13px;
      border: 1px solid rgba(238, 242, 246, .10); background: rgba(10, 19, 32, .82);
      -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
      color: #c9d2dc; cursor: pointer; font: 400 19px/1 system-ui, sans-serif;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 6px 20px rgba(0, 0, 0, .35);
      transition: background .15s ease, color .15s ease, border-color .15s ease, transform .15s ease; }
    #cloudsave-btn:hover { background: rgba(23, 34, 47, .95); color: #eef2f6; border-color: rgba(238, 242, 246, .18); transform: translateY(-1px); }
    #cloudsave-btn:active { transform: scale(.95); }
    #cloudsave-panel { position: fixed; left: 14px; bottom: 64px; z-index: 99991;
      width: 288px; max-width: calc(100vw - 28px); max-height: min(72vh, 560px); overflow: auto; overscroll-behavior: contain;
      border-radius: 14px; background: rgba(9, 17, 28, .97);
      -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
      color: #eef2f6; border: 1px solid rgba(238, 242, 246, .09);
      box-shadow: 0 18px 50px rgba(0, 0, 0, .5), 0 2px 6px rgba(0, 0, 0, .3);
      font: 400 13px/1.45 "Schibsted Grotesk", system-ui, sans-serif; text-align: left; letter-spacing: normal;
      padding: 2px 12px 12px; display: none; transform-origin: bottom left;
      animation: cs-in .18s cubic-bezier(.2, .8, .2, 1);
      scrollbar-width: thin; scrollbar-color: #2a3747 transparent; }
    @keyframes cs-in { from { opacity: 0; transform: translateY(6px) scale(.98); } to { opacity: 1; transform: none; } }
    #cloudsave-panel * { box-sizing: border-box; text-align: left; }
    #cloudsave-panel .cs-home { display: inline-flex; align-items: center; min-height: 34px; color: #7f8c9c; text-decoration: none;
      font: 500 13px/1 "Schibsted Grotesk", system-ui, sans-serif; transition: color .15s ease; }
    #cloudsave-panel .cs-home:hover { color: #eef2f6; }
    #cloudsave-panel h3 { margin: 0 0 2px; padding: 0; font: 700 15px/1.2 "Schibsted Grotesk", system-ui, sans-serif;
      letter-spacing: -.01em; color: #eef2f6; text-transform: none; }
    #cloudsave-panel .cs-status { color: #9aa6b4; font-size: 12px; margin: 0; }
    #cloudsave-panel #cloudsave-sync { color: #66727f; font-size: 11.5px; margin: 1px 0 10px; }
    #cloudsave-panel button { -webkit-appearance: none; appearance: none; margin: 0; min-height: 32px; padding: 0 12px;
      border: 1px solid rgba(238, 242, 246, .10); border-radius: 8px; background: rgba(238, 242, 246, .04); color: #eef2f6;
      font: 500 12px/1 "Schibsted Grotesk", system-ui, sans-serif; letter-spacing: normal; text-transform: none; white-space: nowrap; text-align: center;
      cursor: pointer; box-shadow: none; transition: background .15s ease, border-color .15s ease, transform .1s ease; }
    #cloudsave-panel button:hover { background: rgba(238, 242, 246, .09); border-color: rgba(238, 242, 246, .18); }
    #cloudsave-panel button:active { transform: scale(.97); }
    #cloudsave-panel #cloudsave-now { width: 100%; min-height: 34px; margin: 0 0 6px; background: #eef2f6; border-color: #eef2f6;
      color: #050b14; font-size: 13px; font-weight: 600; }
    #cloudsave-panel #cloudsave-now:hover { background: #fff; border-color: #fff; }
    #cloudsave-panel #cloudsave-now:disabled { opacity: .6; cursor: default; transform: none; }
    #cloudsave-panel .cs-row { display: flex; align-items: center; gap: 6px; margin: 0 -8px; padding: 8px; border-radius: 9px;
      transition: background .15s ease; }
    #cloudsave-panel .cs-row:hover { background: rgba(238, 242, 246, .04); }
    #cloudsave-panel .cs-row span { flex: 1; min-width: 0; line-height: 1.35; }
    #cloudsave-panel .cs-row b { font-weight: 600; font-size: 13px; }
    #cloudsave-panel .cs-row small { color: #7f8c9c; font-size: 11.5px; }
    #cloudsave-panel .cs-row button:last-child { width: 32px; padding: 0; font-size: 14px; }
    #cloudsave-panel .cs-empty { color: #7f8c9c; padding: 10px 0 4px; font-size: 12px; }
    #cloudsave-panel #cloudsave-code { margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(238, 242, 246, .07); }
    #cloudsave-panel .cs-code-head { font: 500 13px/1.3 "Schibsted Grotesk", system-ui, sans-serif;
      color: #9aa6b4; margin-bottom: 6px; }
    #cloudsave-panel .cs-code-hint { color: #7f8c9c; font-size: 12px; line-height: 1.5; margin-bottom: 10px; }
    #cloudsave-panel .cs-code-row { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; }
    #cloudsave-panel .cs-code-row code { flex: 1; min-width: 0; font: 400 11px/1.4 "IBM Plex Mono", ui-monospace, monospace;
      color: #c9d2dc; background: rgba(0, 0, 0, .35); border: 1px solid rgba(238, 242, 246, .07);
      padding: 8px; border-radius: 8px; overflow-wrap: anywhere; user-select: all; }
    #cloudsave-panel #cloudsave-file, #cloudsave-panel #cloudsave-upload { flex: 1; }
    #cloudsave-panel #cloudsave-enter { width: 100%; background: transparent; border-style: dashed; color: #aab4c0; }
    #cloudsave-panel #cloudsave-enter:hover { color: #eef2f6; }
    #cloudsave-panel .cs-viewing { background: rgba(183, 166, 255, .08); border: 1px solid rgba(183, 166, 255, .22);
      border-radius: 9px; padding: 8px; margin: 4px 0 6px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    #cloudsave-panel .cs-viewing div { flex-basis: 100%; font-size: 12px; }
    #cloudsave-panel .cs-viewing code { font: 400 11px/1 "IBM Plex Mono", ui-monospace, monospace; }
    #cloudsave-toast { position: fixed; left: 14px; bottom: 64px; z-index: 99992; max-width: calc(100vw - 28px);
      background: rgba(9, 17, 28, .96); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
      color: #eef2f6; border: 1px solid rgba(238, 242, 246, .09); border-radius: 10px; padding: 9px 14px;
      font: 500 13px/1.35 "Schibsted Grotesk", system-ui, sans-serif; text-align: left; letter-spacing: normal;
      box-shadow: 0 10px 30px rgba(0, 0, 0, .4);
      opacity: 0; transform: translateY(8px) scale(.98); pointer-events: none;
      transition: opacity .22s ease, transform .22s cubic-bezier(.2, .8, .2, 1); }
    #cloudsave-toast.show { opacity: 1; transform: none; }
    /* the panel already shows the save status, so a toast would only cover it */
    #cloudsave-panel[style*="block"] ~ #cloudsave-toast { opacity: 0; }
    #cloudsave-toast .cs-check { color: #b7a6ff; font-weight: 700; margin-right: 2px; }
    #cloudsave-toast .cs-check svg { width: 15px; height: 15px; vertical-align: -2px; }
    #cloudsave-btn svg { width: 20px; height: 20px; }
    #cloudsave-panel button svg { width: 16px; height: 16px; display: block; }
    @keyframes cs-pulse {
      0% { box-shadow: 0 0 0 0 #b7a6ffb0; }
      100% { box-shadow: 0 0 0 14px #b7a6ff00; }
    }
    #cloudsave-btn.saved-pulse { animation: cs-pulse .9s ease-out 2; border-color: #b7a6ff; color: #eef2f6; }
    #cloudsave-btn:focus-visible, #cloudsave-panel button:focus-visible, #cloudsave-panel a:focus-visible { outline: 2px solid #b7a6ff; outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) {
      #cloudsave-panel { animation: none; }
      #cloudsave-toast { transition: none; }
      #cloudsave-btn, #cloudsave-panel button, #cloudsave-panel .cs-row { transition: none; }
      #cloudsave-btn.saved-pulse { animation: none; }
    }
`;
  function nameToDate(n) {
    const m = n.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})/);
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7])) : null;
  }
  function fmtWhen(n) {
    const d = nameToDate(n);
    if (!d) return { abs: n, rel: "" };
    const abs = d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const mins = Math.round((Date.now() - d.getTime()) / 60000);
    const rel = mins < 1 ? "just now"
      : mins < 60 ? `${mins} min ago`
      : mins < 1440 ? `${Math.round(mins / 60)}h ago`
      : `${Math.round(mins / 1440)}d ago`;
    return { abs, rel };
  }
  async function refreshList() {
    const list = document.getElementById("cloudsave-list");
    if (!list) return;
    try {
      const saves = await (await fetch(`${API}/saves?u=${viewUID}`)).json();
      list.innerHTML = "";
      if (viewUID !== UID) {
        const bar = document.createElement("div");
        bar.className = "cs-viewing";
        bar.innerHTML = '<div>Viewing saves for code <code>' + viewUID.slice(0, 8) + '&hellip;</code></div>';
        const back = document.createElement("button");
        back.textContent = "Back to mine";
        back.onclick = () => { viewUID = UID; refreshList(); };
        const adopt = document.createElement("button");
        adopt.textContent = "Make this my code";
        adopt.onclick = () => {
          if (!confirm("Use this code as YOUR save code from now on? It becomes your code for every game on this site, and your future autosaves go to it. (Use this to recover your own saves, not for a friend's code.)")) return;
          localStorage.setItem(SHARED_KEY, viewUID);
          localStorage.setItem(OWN_KEY, viewUID);
          fetch(`${API}/saves/pin?u=${viewUID}`, { method: "POST" }).catch(() => {});
          localStorage.removeItem(LASTHASH_KEY);
          UID = viewUID;
          const cv = document.getElementById("cloudsave-code-val");
          if (cv) cv.textContent = UID;
          setStatus("cloud: code adopted");
          refreshList();
        };
        bar.append(back, adopt);
        list.appendChild(bar);
      }
      if (!saves.length) {
        list.innerHTML += '<div class="cs-empty">No cloud saves yet. Sleep at the end of a day and one appears here.</div>';
        return;
      }
      for (const s of saves) {
        const row = document.createElement("div");
        row.className = "cs-row";
        const label = document.createElement("span");
        const when = fmtWhen(s.name);
        const kind = (s.pinned ? "kept · " : "") + (s.name.includes("-m.") ? "manual save" : "autosave");
        label.innerHTML = `<b>${when.abs}</b><br><small>${kind} · ${when.rel} · ${s.size < 1024 ? "under 1 KB" : Math.round(s.size / 1024) + " KB"}</small>`;
        const rBtn = document.createElement("button");
        rBtn.textContent = "Restore";
        rBtn.onclick = () => restore(s.name).catch((e) => alert("Restore failed: " + e.message));
        const dBtn = document.createElement("button");
        dBtn.innerHTML = ICON_DOWNLOAD;
        dBtn.title = "Download to computer";
        dBtn.setAttribute("aria-label", "Download to computer");
        dBtn.onclick = () => { location.href = `${API}/saves/${s.name}?u=${viewUID}`; };
        row.append(label, rBtn, dBtn);
        list.appendChild(row);
      }
    } catch (e) {
      list.innerHTML = '<div class="cs-empty">Could not load cloud saves. Close this panel and open it again to retry.</div>';
    }
  }
  function buildUi() {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    if (!document.querySelector("link[data-gl-fonts]")) {
      const fonts = document.createElement("link");
      fonts.rel = "stylesheet"; fonts.href = "/fonts/site.css"; fonts.setAttribute("data-gl-fonts", "");
      document.head.appendChild(fonts);
    }
    const btn = document.createElement("button");
    btn.id = "cloudsave-btn";
    btn.title = "Cloud saves";
    btn.setAttribute("aria-label", "Cloud saves");
    btn.innerHTML = ICON_CLOUD;
    const panel = document.createElement("div");
    panel.id = "cloudsave-panel";
    panel.innerHTML = '<a class="cs-home" href="/games">← Arcade</a><h3>Cloud saves</h3><div class="cs-status" id="cloudsave-status">cloud: waiting for game</div>' +
      '<div class="cs-status" id="cloudsave-sync"></div>' +
      '<button id="cloudsave-now">Save to cloud now</button><div id="cloudsave-list"></div>' +
      '<div id="cloudsave-code"><div class="cs-code-head">Save code</div>' +
      '<div class="cs-code-hint">One code holds your saves for every game here, and it stays saved in this browser. Download it as a file to keep a copy, then upload that file if a browser ever forgets you. A friend can enter your code to grab a copy of your save.</div>' +
      '<div class="cs-code-row"><code id="cloudsave-code-val"></code><button id="cloudsave-copy">Copy</button></div>' +
      '<div class="cs-code-row"><button id="cloudsave-file">Download code file</button><button id="cloudsave-upload">Upload code file</button></div>' +
      '<button id="cloudsave-enter">Enter a save code&hellip;</button></div>';
    const setPanel = (open) => {
      panelOpen = open;
      panel.style.display = open ? "block" : "none";
      if (open) { refreshList(); updateSyncInfo(); }
    };
    const dropFocus = () => {
      const el = document.activeElement;
      if (el && el !== document.body && (btn.contains(el) || panel.contains(el))) el.blur();
    };
    btn.onclick = () => { setPanel(!panelOpen); btn.blur(); };
    document.addEventListener("click", (e) => {
      const t = e.target;
      if (panel.contains(t) || btn.contains(t)) return;
      dropFocus();
      if (panelOpen) setPanel(false);
    }, true);
    document.addEventListener("keydown", (e) => {
      if (panelOpen || (e.key !== " " && e.key !== "Enter")) return;
      dropFocus();
    }, true);
    setInterval(() => { if (panelOpen) updateSyncInfo(); }, 5000);
    document.body.append(btn, panel);
    setTimeout(() => toast("Your progress saves to the cloud automatically", { icon: ICON_CLOUD, ms: 5500 }), 1500);
    statusEl = document.getElementById("cloudsave-status");
    document.getElementById("cloudsave-now").onclick = async () => {
      const b = document.getElementById("cloudsave-now");
      b.disabled = true; b.textContent = "Saving…";
      clearTimeout(uploadTimer);
      await uploadSnapshot(true);
      b.disabled = false; b.textContent = "Save to cloud now";
      refreshList();
    };
    document.getElementById("cloudsave-code-val").textContent = UID;
    document.getElementById("cloudsave-copy").onclick = async () => {
      const b = document.getElementById("cloudsave-copy");
      try {
        await navigator.clipboard.writeText(UID);
        b.textContent = "Copied!";
      } catch {
        prompt("Copy your save code:", UID);
        b.textContent = "Copy";
        return;
      }
      setTimeout(() => { b.textContent = "Copy"; }, 2000);
    };
    document.getElementById("cloudsave-enter").onclick = async () => {
      const code = (prompt("Paste a save code (yours to recover, or a friend's to borrow their save):") || "").trim().toLowerCase();
      if (!code) return;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(code)) {
        alert("That doesn't look like a valid save code.");
        return;
      }
      viewUID = code;
      refreshList();
    };

    // ---- the save code as a file, so nobody has to copy it by hand ----
    function downloadCodeFile() {
      const text = "neekoras.com save code\n" + UID + "\n\nKeep this file. If a browser ever forgets your saves, open any game on neekoras.com, click the cloud button and choose Upload code file.\n";
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "neekoras-save-code.txt";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    document.getElementById("cloudsave-file").onclick = downloadCodeFile;
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".txt,text/plain";
    fileInput.style.display = "none";
    document.body.appendChild(fileInput);
    document.getElementById("cloudsave-upload").onclick = () => { fileInput.value = ""; fileInput.click(); };
    fileInput.onchange = async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      const m = (await f.text()).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      if (!m) { alert("No save code found in that file."); return; }
      const code = m[0].toLowerCase();
      if (code === UID) { toast("That is already your save code"); return; }
      if (!confirm("Use the save code from this file from now on? Your saves for every game on this site come back with it.")) return;
      localStorage.setItem(SHARED_KEY, code);
      localStorage.setItem(OWN_KEY, code);
      localStorage.setItem(CODE_FILE_KEY, "done");
      fetch(`${API}/saves/pin?u=${code}`, { method: "POST" }).catch(() => {});
      localStorage.removeItem(LASTHASH_KEY);
      UID = code;
      viewUID = code;
      const cv = document.getElementById("cloudsave-code-val");
      if (cv) cv.textContent = UID;
      setStatus("cloud: code restored from file");
      toast("Save code restored. Click Restore on a save to load it.", { icon: ICON_CLOUD, ms: 7000 });
      refreshList();
    };
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", buildUi);
  } else {
    buildUi();
  }
})();
