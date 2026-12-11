// The hosted page's /chain: forwards the page's Blockfrost calls to preprod with the key held in
// this function's environment (BLOCKFROST_PROJECT_ID), as vite.config.ts's proxy does under
// `just frontend`. The key never reaches the browser. Deployed beside dist/ (see ../README.md).
const UPSTREAM = "https://cardano-preprod.blockfrost.io/api/v0/";
// The only writes the page makes: submit a transaction and ask for its execution units.
const POSTS = new Set(["tx/submit", "utils/txs/evaluate", "utils/txs/evaluate/utxos"]);

/** The upstream URL for a request, or null when it is not one the page makes. */
export function target(method, url) {
  const u = new URL(url);
  const path = (u.searchParams.get("__path") ?? "").replace(/^\/+/, "");
  u.searchParams.delete("__path");
  if (!/^[A-Za-z0-9_.\-/]*$/.test(path) || path.split("/").includes("..")) return null;
  if (method !== "GET" && !(method === "POST" && POSTS.has(path))) return null;
  const query = u.searchParams.toString();
  return UPSTREAM + path + (query ? `?${query}` : "");
}

async function forward(request) {
  const to = target(request.method, request.url);
  if (!to) return new Response("not a call this page makes", { status: 403 });
  const key = process.env.BLOCKFROST_PROJECT_ID;
  if (!key) return new Response("no provider key on this deployment", { status: 503 });
  const headers = { project_id: key };
  const type = request.headers.get("content-type");
  if (type) headers["content-type"] = type;
  const body = request.method === "POST" ? await request.arrayBuffer() : undefined;
  const res = await fetch(to, { method: request.method, headers, body });
  return new Response(res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
  });
}

export const GET = forward;
export const POST = forward;
