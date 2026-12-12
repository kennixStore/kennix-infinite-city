const finite = value => Number.isFinite(value) ? value : 0;

export function buildRaceResultsViewModel(snapshot, { destroyed = false, mode = "circuit" } = {}) {
  const rawResults = Array.isArray(snapshot?.results) ? snapshot.results : [];
  const results = rawResults
    .map((result, index) => ({
      position: Number.isFinite(result.position) ? result.position : index + 1,
      carId: String(result.carId || ""),
      name: String(result.name || "DRIVER"),
      finishTime: Number.isFinite(result.finishTime) && result.finishTime > 0 ? result.finishTime : null
    }))
    .sort((a, b) => a.position - b.position);
  const player = results.find(result => result.carId === "player");
  const classified = results.filter(result => result.finishTime !== null);
  const fastestFinisher = classified.reduce((best, result) =>
    !best || result.finishTime < best.finishTime ? result : best, null);
  return {
    destroyed: Boolean(destroyed),
    mode: mode === "time-trial" ? "time-trial" : "circuit",
    playerPosition: player?.position ?? null,
    playerFinishTime: destroyed ? null : player?.finishTime ?? null,
    winner: classified[0] || results[0] || null,
    fastestFinisher,
    classifiedCount: classified.length,
    gridSize: results.length || (Array.isArray(snapshot?.standings) ? snapshot.standings.length : 0),
    lapLimit: Math.max(1, Math.floor(finite(snapshot?.lapLimit)) || 1),
    elapsed: Math.max(0, finite(snapshot?.elapsed)),
    results
  };
}
