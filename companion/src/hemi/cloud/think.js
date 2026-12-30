// Where Hemi's thinking models will answer. Nothing is connected yet.
//
// worker.js sends POST /api/think here, with the same `budget` as every other route: call
// `await budget.spend(kind, neurons)` before a model and answer 429 when it says false.
export async function think() {
  return Response.json({ problem: "not-connected" }, { status: 501, headers: { "cache-control": "no-store" } });
}
