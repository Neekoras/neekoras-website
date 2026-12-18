import { downloadGameFile, soloGame } from "/games/shared/solo-fps.js?v=1";

const build = new URL("./Build/dwasm-v1/", import.meta.url);

soloGame({
  title: "DOOM",
  saveHint: "Use F2 or the game menu to save here. Use F3 to load a save.",
  async start({ canvas, loader }) {
    const [{ Archive }, archiveBytes] = await Promise.all([
      import(new URL("libarchive.js", build)),
      downloadGameFile(new URL("doom19s.zip", build), 2450688, loader),
    ]);
    loader.starting("Opening the original shareware archive");
    const zip = await Archive.open(new File([archiveBytes], "doom19s.zip"));
    let parts;
    try {
      const files = await zip.getFilesObject();
      parts = await Promise.all([files["DOOMS_19.1"].extract(), files["DOOMS_19.2"].extract()]);
    } finally {
      await zip.close();
    }
    const lha = await Archive.open(new File(parts, "doom.lzh"));
    let wad;
    try {
      const files = await lha.getFilesObject();
      wad = new Uint8Array(await (await files["DOOM1.WAD"].extract()).arrayBuffer());
    } finally {
      await lha.close();
    }
    if (wad.length !== 4196020) throw new Error("The DOOM game data did not extract correctly.");

    loader.starting();
    const fs = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("DOOM took too long to start.")), 45_000);
      const fail = () => {
        clearTimeout(timeout);
        reject(new Error("DOOM could not start. Reload to try again."));
      };
      window.Module = {
        canvas,
        arguments: ["-iwad", "/doom1.wad", "-width", "640", "-height", "400"],
        locateFile: name => new URL(name, build).href,
        onAbort: fail,
        onRuntimeInitialized() { FS.writeFile("/doom1.wad", wad); },
        hideConsole() {
          clearTimeout(timeout);
          requestAnimationFrame(() => {
            TabPause.attach(Module);
            resolve(FS);
          });
        },
        captureMouse() {},
        softExit() { location.reload(); },
      };
      canvas.addEventListener("click", () => {
        if (!document.pointerLockElement) canvas.requestPointerLock()?.catch(() => {});
      });
      const script = document.createElement("script");
      script.src = new URL("index.js", build);
      script.onerror = fail;
      document.head.append(script);
    });
    return {
      fs,
      root: "/dwasm",
      matches: path => /^(?:[\w-]+\/)*[\w-]+\.dsg$/i.test(path),
      flush: () => new Promise((resolve, reject) => fs.syncfs(error => error ? reject(error) : resolve())),
    };
  },
});
