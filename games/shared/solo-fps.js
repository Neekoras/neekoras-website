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

export async function soloGame({ title, mount, extensions, saveHint, start }) {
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
      if (gameGesture && document.activeElement === canvas && document.getElementById("cloudsave-panel")?.style.display !== "block") {
        return lockPointer(options)?.catch(() => {});
      }
    };
  }
  const loader = GameLoader({ title });
  try {
    if (!await holdGameLock(game)) {
      loader.fail("This game is open in another tab. Close that tab and reload to play here.");
      return;
    }
    window.UNITY_CLOUDSAVE = { slug: game, mount, extensions, canvas, saveHint };
    const cloud = import("/games/shared/unity-cloudsave.js?v=20261218.2").catch(error => console.warn("Cloud saves could not load:", error));
    canvas.hidden = false;
    await start({ canvas, loader });
    loader.done();
    canvas.focus();
    await cloud;
    window.UnityCloudSave?.started();
  } catch (error) {
    console.error(error);
    loader.fail(error.message || "Check your connection and reload to try again.");
  }
}
