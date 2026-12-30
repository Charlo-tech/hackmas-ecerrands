import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./lib/config.js";
import { getDb, listOrders } from "./lib/db.js";
import { handleTurn, refreshActiveOrders, refreshOrder, snapshot } from "./lib/agent.js";
import { deepgramConfigured, speakText, transcribeAudio } from "./lib/deepgram.js";
import { boxConfigured, probeBox } from "./lib/box.js";
import { pineconeConfigured, probePinecone } from "./lib/pinecone.js";
import { llmMode } from "./lib/llm.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");

getDb();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".webm": "audio/webm",
};

function send(res, status, body, headers = {}) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, { "Content-Length": payload.length, ...headers });
  res.end(payload);
}

function sendJson(res, status, data) {
  send(res, status, JSON.stringify(data), { "Content-Type": "application/json; charset=utf-8" });
}

async function readBody(req, limit = 12 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Request too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function safeJoin(root, requestPath) {
  const decoded = decodeURIComponent(requestPath.split("?")[0]);
  const resolved = path.normalize(path.join(root, decoded));
  if (!resolved.startsWith(root)) return null;
  return resolved;
}

let statusCache = { at: 0, value: null };

async function connectorStatus() {
  if (statusCache.value && Date.now() - statusCache.at < 20000) return statusCache.value;
  const [box, pinecone] = await Promise.all([probeBox(), probePinecone()]);
  const value = {
    demoMode: config.demoMode || (!deepgramConfigured() && !boxConfigured() && !pineconeConfigured()),
    gatewayBaseUrl: config.gatewayBaseUrl,
    deepgram: {
      configured: deepgramConfigured(),
      mode: deepgramConfigured() ? "configured" : "fallback",
      fallback: "typed input + browser speechSynthesis",
    },
    box: {
      configured: boxConfigured(),
      ...box,
      fallback: "receipts saved on the Sprite disk",
    },
    pinecone: {
      configured: pineconeConfigured(),
      ...pinecone,
      fallback: "SQLite keyword search",
    },
    llm: llmMode(),
  };
  statusCache = { at: Date.now(), value };
  return value;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && url.pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, service: "ecerrands-voice-dispatcher" });
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      await refreshActiveOrders();
      return sendJson(res, 200, { ...(await connectorStatus()), ...snapshot() });
    }

    if (req.method === "POST" && url.pathname === "/api/turn") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const sessionId = body.sessionId || "demo";
      const result = await handleTurn(sessionId, body.text || "");
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && url.pathname === "/api/audio") {
      const sessionId = url.searchParams.get("sessionId") || "demo";
      const audio = await readBody(req);
      if (!deepgramConfigured()) {
        return sendJson(res, 200, {
          speak: "Voice is in demo mode. Type the order, or set DEEPGRAM_CONNECTION_ID on the Sprite.",
          transcript: "",
          fallback: true,
        });
      }
      const { transcript } = await transcribeAudio(audio, req.headers["content-type"] || "audio/webm");
      if (!transcript) {
        return sendJson(res, 200, { speak: "I heard silence. Try again or type the order.", transcript: "" });
      }
      const result = await handleTurn(sessionId, transcript);
      return sendJson(res, 200, { ...result, transcript });
    }

    if (req.method === "POST" && url.pathname === "/api/speak") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      if (!deepgramConfigured()) {
        return sendJson(res, 200, { fallback: "speechSynthesis" });
      }
      try {
        const spoken = await speakText(body.text || "");
        return send(res, 200, spoken.buffer, { "Content-Type": spoken.contentType });
      } catch (error) {
        return sendJson(res, 200, { fallback: "speechSynthesis", detail: error.message });
      }
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/orders/")) {
      const id = decodeURIComponent(url.pathname.slice("/api/orders/".length));
      const order = await refreshOrder(id);
      if (!order) return sendJson(res, 404, { error: "Order not found" });
      return sendJson(res, 200, order);
    }

    if (req.method === "GET" && url.pathname === "/api/orders") {
      await refreshActiveOrders();
      return sendJson(res, 200, { orders: listOrders(12) });
    }

    if (req.method === "GET" && url.pathname.startsWith("/receipts/")) {
      const file = safeJoin(path.join(config.dataDir, "receipts"), url.pathname.slice("/receipts".length));
      if (!file || !fs.existsSync(file)) return send(res, 404, "Not found");
      const ext = path.extname(file);
      return send(res, 200, fs.readFileSync(file), { "Content-Type": MIME[ext] || "application/octet-stream" });
    }

    if (req.method === "GET" && url.pathname === "/favicon.ico") {
      return send(res, 204, "");
    }

    let filePath = url.pathname === "/" ? path.join(publicDir, "index.html") : safeJoin(publicDir, url.pathname);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      return send(res, 404, "Not found");
    }
    const ext = path.extname(filePath);
    return send(res, 200, fs.readFileSync(filePath), { "Content-Type": MIME[ext] || "application/octet-stream" });
  } catch (error) {
    console.error(error);
    return sendJson(res, 500, { error: error.message || "Server error" });
  }
});

server.listen(config.port, config.host, () => {
  console.log(`EcErrands Voice Dispatcher on http://${config.host}:${config.port}`);
});

setInterval(() => {
  refreshActiveOrders().catch((error) => console.error(error));
}, 2000);
