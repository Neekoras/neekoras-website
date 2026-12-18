export async function downloadGameFile(url, size, loader) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status})`);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > size) throw new Error("Game download is larger than expected");
      bytes.set(value, offset);
      offset += value.length;
      loader.download(offset, size);
    }
    if (offset !== size) throw new Error("Game download is incomplete");
    return bytes;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function holdGameLock(game) {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve, reject) => {
    navigator.locks.request(`neekoras-${game}`, { ifAvailable: true }, async lock => {
      resolve(Boolean(lock));
      // The browser releases this with the document, so a cached page cannot resume without its lock.
      if (lock) await new Promise(() => {});
    }).catch(reject);
  });
}

export function soloGame({ title, saveHint, start }) {
  const game = document.body.dataset.game;
  const canvas = document.getElementById("canvas");
  canvas.addEventListener("contextmenu", event => event.preventDefault());
  if (canvas.requestPointerLock) {
    const lockPointer = canvas.requestPointerLock.bind(canvas);
    let gameGesture = false;
    for (const type of ["pointerdown", "keydown"]) {
      window.addEventListener(type, event => { gameGesture = event.target === canvas; }, { capture: true });
    }
    canvas.requestPointerLock = options => {
      if (gameGesture && document.activeElement === canvas && !document.querySelector(".fps-dialog[open]")) {
        return lockPointer(options)?.catch(() => {});
      }
    };
  }
  const play = document.getElementById("play");
  play.disabled = false;
  play.addEventListener("click", async () => {
    play.disabled = true;
    const loader = GameLoader({ title });
    try {
      if (!await holdGameLock(game)) {
        loader.fail("This game is open in another tab. Close that tab and reload to play here.");
        return;
      }
      document.getElementById("launch").hidden = true;
      canvas.hidden = false;
      const saves = await start({ canvas, loader });
      installSavePanel(game, canvas, saveHint, saves);
      loader.done();
      canvas.focus();
    } catch (error) {
      console.error(error);
      loader.fail(error.message || "Check your connection and reload to try again.");
    }
  });
}

const MAX_BACKUP = 32 * 1024 * 1024;

function installSavePanel(game, canvas, hint, { fs, root, matches, flush }) {
  const controls = document.createElement("nav");
  controls.className = "fps-controls";
  controls.setAttribute("aria-label", "Game controls");
  controls.innerHTML = '<a href="/games">← Arcade</a><button type="button">Saves</button>';
  document.body.append(controls);

  const dialog = document.createElement("dialog");
  dialog.className = "fps-dialog";
  dialog.setAttribute("aria-labelledby", "fps-save-title");
  dialog.innerHTML = `
    <h2 id="fps-save-title">Save and restore</h2>
    <p class="fps-save-help"></p>
    <p>Backups are files you can keep or move to another browser. Restoring replaces any save in the same slot.</p>
    <div class="fps-actions">
      <button type="button" data-export>Download backup</button>
      <button type="button" data-import>Restore backup</button>
      <button type="button" data-close>Close</button>
    </div>
    <input type="file" accept=".json,application/json" hidden>
    <output role="status"></output>`;
  document.body.append(dialog);
  dialog.querySelector(".fps-save-help").textContent = hint;
  const status = dialog.querySelector("output");
  const input = dialog.querySelector("input");
  const exportButton = dialog.querySelector("[data-export]");
  const importButton = dialog.querySelector("[data-import]");

  function open() {
    if (dialog.open) return;
    if (document.pointerLockElement) document.exitPointerLock();
    status.textContent = "";
    dialog.showModal();
  }
  controls.querySelector("button").onclick = open;
  window.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "KeyS") {
      event.preventDefault();
      event.stopImmediatePropagation();
      open();
    }
  }, { capture: true });
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.addEventListener("close", () => canvas.focus());

  function collect(dir = "") {
    const folder = dir ? `${root}/${dir}` : root;
    if (!fs.analyzePath(folder).exists) return [];
    return fs.readdir(folder).filter(name => name !== "." && name !== "..").flatMap(name => {
      const path = dir ? `${dir}/${name}` : name;
      const mode = fs.stat(`${root}/${path}`).mode;
      if (fs.isDir(mode)) return collect(path);
      if (!matches(path)) return [];
      const bytes = fs.readFile(`${root}/${path}`);
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      return [{ path, data: btoa(binary) }];
    });
  }

  exportButton.onclick = () => {
    try {
      const files = collect();
      if (!files.length) throw new Error("No saves yet. Save in the game first.");
      const blob = new Blob([JSON.stringify({ game, version: 1, files })], { type: "application/json" });
      if (blob.size > MAX_BACKUP) throw new Error("These saves are too large to back up together.");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `neekoras-${game}-saves.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      status.textContent = "Backup downloaded.";
    } catch (error) {
      status.textContent = error.message;
    }
  };

  importButton.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    exportButton.disabled = importButton.disabled = true;
    try {
      if (file.size > MAX_BACKUP) throw new Error("This backup is too large.");
      const backup = JSON.parse(await file.text());
      if (backup?.game !== game || backup.version !== 1 || !Array.isArray(backup.files) || !backup.files.length) {
        throw new Error("Choose a save backup for this game.");
      }
      const paths = new Set();
      const entries = backup.files.map(({ path, data }) => {
        if (typeof path !== "string" || !/^(?:[\w-]+\/)*[\w.-]+$/.test(path) || !matches(path) ||
            paths.has(path) || typeof data !== "string") throw new Error("This backup contains an invalid save.");
        paths.add(path);
        return { path: `${root}/${path}`, bytes: Uint8Array.from(atob(data), char => char.charCodeAt(0)) };
      });
      for (const { path, bytes } of entries) {
        fs.mkdirTree(path.slice(0, path.lastIndexOf("/")));
        fs.writeFile(path, bytes);
      }
      await flush();
      status.textContent = "Backup restored. Open the game’s Load menu to continue.";
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? "This file is not a valid save backup." : error.message || "Could not restore this backup.";
    } finally {
      exportButton.disabled = importButton.disabled = false;
    }
  };
}
