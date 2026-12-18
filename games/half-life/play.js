import { downloadGameFile, soloGame } from "/games/shared/solo-fps.js?v=1";

const build = new URL("./Build/xash-v1/", import.meta.url);
const upstream = "https://x8bitrain.github.io/webXash/hl/uplink.zip";
const mirror = "https://raw.githubusercontent.com/x8BitRain/webXash/8b4b210865584857a30fa7a1cae832530bbddbeb/public/hl/uplink.zip";
const size = 30578171;
const expectedHash = "3ac735117a99b9a17d3d3a133b86a9f7b48b5ca82ff96ad6f7f764fa327d1088";
const cacheName = "neekoras-uplink-v1";
const libraries = {
  xash: "xash-thI56A93.wasm",
  filesystem: "filesystem_stdio-Dpg9uQdT.wasm",
  menu: "libmenu-DC1ehRQI.wasm",
  client: "client_emscripten_wasm32-DXGA0NLo.wasm",
  server: "hl_emscripten_wasm32-BA4c6TT5.wasm",
};
const renderer = "libref_webgl2-Cy5bKI3U.wasm";

async function verified(bytes) {
  if (bytes.length !== size) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") === expectedHash;
}

async function demoFiles(loader) {
  const cache = await caches.open(cacheName).catch(() => null);
  try {
    const cached = await cache?.match(mirror);
    if (cached) {
      const bytes = new Uint8Array(await cached.arrayBuffer());
      if (await verified(bytes)) {
        loader.cached();
        return bytes;
      }
    }
  } catch (error) {
    console.warn("Could not read the Uplink cache:", error.message);
  }
  for (const url of [upstream, mirror]) {
    try {
      const bytes = await downloadGameFile(url, size, loader);
      loader.starting("Checking the Uplink download");
      if (!await verified(bytes)) throw new Error("Unexpected Uplink archive");
      if (cache) cache.put(mirror, new Response(bytes)).catch(error => console.warn("Could not cache Uplink:", error.message));
      return bytes;
    } catch (error) {
      console.warn("Uplink download:", error.message);
    }
  }
  throw new Error("Uplink could not download. Check your connection and reload to try again.");
}

soloGame({
  title: "Half-Life: Uplink",
  saveHint: "Use Save game in the Half-Life menu. F6 quicksaves and F7 quickloads.",
  async start({ canvas, loader }) {
    const [{ Xash3D }, { unzipSync }, zip, extrasResponse] = await Promise.all([
      import(new URL("index-DynD-a7q.js", build)),
      import(new URL("fflate.js", build)),
      demoFiles(loader),
      fetch(new URL("extras-CJ2dPHyN.pk3", build)),
    ]);
    if (!extrasResponse.ok) throw new Error("Half-Life engine resources could not download.");
    const extras = new Uint8Array(await extrasResponse.arrayBuffer());
    loader.starting("Opening Uplink");

    let gameReady;
    const firstFrame = new Promise(resolve => { gameReady = resolve; });
    const engine = new Xash3D({
      canvas,
      renderer: "gles3compat",
      arguments: ["-windowed", "-width", "640", "-height", "480", "+volume", "0.4", "+exec", "arcade.cfg"],
      libraries: Object.fromEntries(Object.entries(libraries).map(([type, name]) => [type, new URL(name, build).href])),
      module: {
        postMainLoop: gameReady,
        locateFile(name) {
          const files = {
            "xash.wasm": libraries.xash,
            "filesystem_stdio.wasm": libraries.filesystem,
            "cl_dlls/menu_emscripten_wasm32.wasm": libraries.menu,
            "cl_dlls/client_emscripten_wasm32.wasm": libraries.client,
            "dlls/hl_emscripten_wasm32.wasm": libraries.server,
            "libref_webgl2.wasm": renderer,
          };
          return files[name] ? new URL(files[name], build).href : name;
        },
      },
    });
    await engine.init();
    const fs = engine.em.FS;
    fs.mkdirTree("/rodir");
    const files = unzipSync(zip, { filter: ({ name }) => /^valve\//i.test(name) && !name.endsWith("/") });
    for (const [name, content] of Object.entries(files)) {
      const path = `/rodir/${name}`;
      fs.mkdirTree(path.slice(0, path.lastIndexOf("/")));
      fs.writeFile(path, content, { canOwn: true });
    }
    fs.writeFile("/rodir/extras.pk3", extras, { canOwn: true });
    const localization = await fetch(new URL("mainui-english.txt", import.meta.url));
    if (!localization.ok) throw new Error("Half-Life menu resources could not download.");
    fs.mkdirTree("/rodir/valve/resource");
    fs.writeFile("/rodir/valve/resource/mainui_english.txt", await localization.text());
    fs.writeFile("/rodir/valve/arcade.cfg", 'bind "F6" "save quick"\nbind "F7" "load quick"\nbind "c" "+duck"\n');
    fs.chdir("/rodir");

    // This build writes into the active game directory, despite the wrapper's /rodir name.
    const root = "/rodir/valve/save";
    fs.mkdirTree(root);
    fs.mount(fs.filesystems.IDBFS, { autoPersist: true }, root);
    const sync = populate => new Promise((resolve, reject) => fs.syncfs(populate, error => error ? reject(error) : resolve()));
    try { await sync(true); } catch (error) { console.warn("Could not read browser saves:", error); }

    loader.starting();
    let timeout;
    try {
      engine.main();
      await Promise.race([firstFrame, new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Half-Life could not start. Check that WebGL 2 is enabled, then reload.")), 45_000);
      })]);
    } finally {
      clearTimeout(timeout);
    }
    TabPause.attach(engine.em);
    return { fs, root, matches: path => /^[\w-]+\.(sav|bmp)$/i.test(path), flush: () => sync(false) };
  },
});
