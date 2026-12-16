(function () {
  const storage = new LocalStorageManager();
  const status = document.getElementById("save-status");
  const picker = document.getElementById("save-file");
  const isScore = value => Number.isSafeInteger(value) && value >= 0;

  function isBoard(board) {
    if (board === null) return true;
    const grid = board?.grid;
    if (grid?.size !== 4 || !Array.isArray(grid.cells) || grid.cells.length !== 4) return false;
    if (!isScore(board.score) || ![board.over, board.won, board.keepPlaying].every(flag => typeof flag === "boolean")) return false;
    return grid.cells.every((column, x) => Array.isArray(column) && column.length === 4 &&
      column.every((tile, y) => tile === null || (tile?.position?.x === x && tile.position.y === y &&
        isScore(tile.value) && tile.value >= 2 && Number.isInteger(Math.log2(tile.value)))));
  }

  document.getElementById("download-save").onclick = () => {
    const board = storage.getGameState() || null;
    const best = Number(storage.getBestScore());
    const blob = new Blob([JSON.stringify({ game: "2048", board, best })], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "2048-save.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  document.getElementById("restore-save").onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    picker.value = "";
    if (!file) return;
    try {
      if (file.size > 16384) throw new Error();
      const save = JSON.parse(await file.text());
      if (save?.game !== "2048" || !isScore(save.best) || !isBoard(save.board)) throw new Error();
      if (storage.storage === window.fakeStorage) {
        status.textContent = "Allow browser storage to restore this save.";
        return;
      }
      if (!confirm("Replace your current 2048 board with this save?")) return;
      storage.setBestScore(Math.max(Number(storage.getBestScore()), save.best));
      if (save.board) storage.setGameState(save.board);
      else storage.clearGameState();
      location.reload();
    } catch {
      status.textContent = "Could not restore that save. Choose a 2048 save file.";
    }
  };
})();
