import fs from "node:fs";
import path from "node:path";

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(path.resolve(process.cwd(), ".env"));

function env(name, fallback = "") {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

function num(name, fallback) {
  const value = Number(env(name, String(fallback)));
  return Number.isFinite(value) ? value : fallback;
}

function flag(name) {
  const value = env(name, "").toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

export const config = {
  port: num("PORT", 8080),
  host: env("HOST", "0.0.0.0"),
  dataDir: path.resolve(process.cwd(), env("DATA_DIR", "./data")),
  demoMode: flag("DEMO_MODE"),
  gatewayBaseUrl: env("GATEWAY_BASE_URL", "http://sprite.internal/v1/gateway").replace(/\/$/, ""),
  deepgram: {
    connectionId: env("DEEPGRAM_CONNECTION_ID"),
    provider: env("DEEPGRAM_PROVIDER", "deepgram"),
  },
  box: {
    connectionId: env("BOX_CONNECTION_ID"),
    provider: env("BOX_PROVIDER", "box"),
    parentFolderId: env("BOX_PARENT_FOLDER_ID", "0"),
  },
  pinecone: {
    connectionId: env("PINECONE_CONNECTION_ID"),
    provider: env("PINECONE_PROVIDER", "pinecone"),
    index: env("PINECONE_INDEX", "ecerrands"),
    namespace: env("PINECONE_NAMESPACE", "orders"),
    cloud: env("PINECONE_CLOUD", "aws"),
    region: env("PINECONE_REGION", "us-east-1"),
    embedModel: env("PINECONE_EMBED_MODEL", "multilingual-e5-large"),
    autoCreate: env("PINECONE_AUTO_CREATE", "1") !== "0",
    indexHost: env("PINECONE_INDEX_HOST"),
  },
  llm: {
    openaiConnectionId: env("OPENAI_CONNECTION_ID"),
    anthropicConnectionId: env("ANTHROPIC_CONNECTION_ID"),
    openrouterConnectionId: env("OPENROUTER_CONNECTION_ID"),
    model: env("LLM_MODEL", "gpt-4o-mini"),
    anthropicModel: env("ANTHROPIC_MODEL", "claude-3-5-haiku-latest"),
    openrouterModel: env("OPENROUTER_MODEL", "openai/gpt-4o-mini"),
    openaiBaseUrl: env("OPENAI_BASE_URL").replace(/\/$/, ""),
    openaiApiKey: env("OPENAI_API_KEY"),
    openaiModel: env("OPENAI_MODEL", env("LLM_MODEL", "gpt-4o-mini")),
  },
  pricing: {
    baseKes: num("PRICE_BASE_KES", 180),
    perKmKes: num("PRICE_PER_KM_KES", 45),
    smallKes: num("PRICE_SMALL_KES", 0),
    mediumKes: num("PRICE_MEDIUM_KES", 120),
    largeKes: num("PRICE_LARGE_KES", 250),
    minKes: num("PRICE_MIN_KES", 200),
  },
  deliverySeconds: num("DEMO_DELIVERY_SECONDS", 90),
  nominatimUrl: env("NOMINATIM_URL", "https://nominatim.openstreetmap.org").replace(/\/$/, ""),
  osrmUrl: env("OSRM_URL", "https://router.project-osrm.org").replace(/\/$/, ""),
  geoUserAgent: env(
    "GEO_USER_AGENT",
    "EcErrandsVoiceDispatcher/1.0 (Hack-mas 2026; Nairobi courier demo)"
  ),
};

export function connectorEnabled(connectionId) {
  return Boolean(connectionId) && !config.demoMode;
}

export function gatewayUrl(provider, connectionId, apiPath) {
  const clean = String(apiPath || "").replace(/^\//, "");
  return `${config.gatewayBaseUrl}/${provider}/${connectionId}/${clean}`;
}
