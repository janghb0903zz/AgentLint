// 로컬 개발 서버: 실제 Worker(handleRequest)를 Node에서 그대로 실행한다.
// env.ASSETS는 public/ 을 읽는 shim으로 흉내 낸다(Cloudflare assets의 html_handling과 같은 규칙).
// 사용: npm run dev  (http://localhost:8787)
// 키가 필요하면 .dev.vars 또는 환경변수 GENRANK_API_KEY로 주입한다(저장소에 커밋 금지).
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { handleRequest } from "../src/worker.js";

const root = fileURLToPath(new URL("../public/", import.meta.url));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

function loadDevVars() {
  const file = fileURLToPath(new URL("../.dev.vars", import.meta.url));
  const vars = {};
  if (!existsSync(file)) return vars;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) vars[m[1]] = m[2];
  }
  return vars;
}

async function tryFile(p) {
  const full = normalize(join(root, p));
  if (!full.startsWith(root.endsWith(sep) ? root : root + sep)) return null;
  try {
    const s = await stat(full);
    return s.isFile() ? full : null;
  } catch {
    return null;
  }
}

export const ASSETS = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const p = decodeURIComponent(pathname);
    const candidates = p.endsWith("/") ? [`${p}index.html`] : extname(p) ? [p] : [`${p}.html`, `${p}/index.html`];
    for (const c of candidates) {
      const file = await tryFile(c);
      if (file) return new Response(await readFile(file), { headers: { "content-type": MIME[extname(file)] ?? "application/octet-stream" } });
    }
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

export function createDevServer(env = {}) {
  return createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      headers.set("cf-connecting-ip", req.socket.remoteAddress || "local");
      const host = req.headers.host || "localhost";
      const request = new Request(`http://${host}${req.url}`, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
      const response = await handleRequest(request, { ...env, ASSETS });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      console.error(e);
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("dev server error");
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const vars = loadDevVars();
  const env = { ...vars };
  if (process.env.GENRANK_API_KEY) env.GENRANK_API_KEY = process.env.GENRANK_API_KEY;
  const port = Number(process.env.PORT ?? 8787);
  createDevServer(env).listen(port, () => {
    console.log(`AgentLint dev: http://localhost:${port}  (data: ${env.GENRANK_API_KEY ? "live key set" : "sample snapshot"})`);
  });
}
