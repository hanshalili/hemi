// Where Hemi's thinking models will answer. Nothing is connected yet.
//
// worker.js sends POST /api/think here, with the same `budget` as every other route: call the model
// through `paid` in pay.js, which counts the work first.
export async function think() {
  return Response.json({ problem: "not-connected" }, { status: 501, headers: { "cache-control": "no-store" } });
}
