import { config, connectorEnabled } from "./config.js";
import { gatewayJson } from "./gateway.js";

const PINECONE_HEADERS = {
  "Content-Type": "application/json",
  "X-Pinecone-Api-Version": "2025-10",
};

let indexReady = false;

export function pineconeConfigured() {
  return connectorEnabled(config.pinecone.connectionId);
}

async function pineconeJson(apiPath, options = {}) {
  return gatewayJson(config.pinecone.provider, config.pinecone.connectionId, apiPath, {
    ...options,
    headers: { ...PINECONE_HEADERS, ...(options.headers || {}) },
  });
}

export async function embedTexts(texts, inputType = "passage") {
  const data = await pineconeJson("embed", {
    method: "POST",
    body: JSON.stringify({
      model: config.pinecone.embedModel,
      inputs: texts.map((text) => ({ text })),
      parameters: { input_type: inputType, truncate: "END" },
    }),
  });
  return (data?.data || []).map((row) => row.values);
}

async function describeIndex() {
  try {
    return await pineconeJson(`indexes/${config.pinecone.index}`);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function ensureIndex() {
  if (!pineconeConfigured()) return false;
  if (indexReady) return true;
  const existing = await describeIndex();
  if (existing) {
    indexReady = true;
    return true;
  }
  if (!config.pinecone.autoCreate) return false;
  await pineconeJson("indexes", {
    method: "POST",
    body: JSON.stringify({
      name: config.pinecone.index,
      dimension: 1024,
      metric: "cosine",
      spec: {
        serverless: {
          cloud: config.pinecone.cloud,
          region: config.pinecone.region,
        },
      },
    }),
  });
  for (let i = 0; i < 12; i += 1) {
    const info = await describeIndex();
    if (info?.status?.ready) {
      indexReady = true;
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  indexReady = true;
  return true;
}

export async function upsertMemory(id, text, metadata) {
  if (!pineconeConfigured()) return false;
  await ensureIndex();
  const [values] = await embedTexts([text], "passage");
  if (!values) return false;
  await pineconeJson(`indexes/${config.pinecone.index}/vectors/upsert`, {
    method: "POST",
    body: JSON.stringify({
      namespace: config.pinecone.namespace,
      vectors: [{ id, values, metadata: { ...metadata, text: text.slice(0, 800) } }],
    }),
  });
  return true;
}

export async function queryMemory(text, topK = 5) {
  if (!pineconeConfigured()) return [];
  await ensureIndex();
  const [values] = await embedTexts([text], "query");
  if (!values) return [];
  const data = await pineconeJson(`indexes/${config.pinecone.index}/query`, {
    method: "POST",
    body: JSON.stringify({
      namespace: config.pinecone.namespace,
      vector: values,
      topK,
      includeMetadata: true,
    }),
  });
  return data?.matches || [];
}

export async function probePinecone() {
  if (!pineconeConfigured()) return { ok: false, mode: "fallback" };
  try {
    await pineconeJson("indexes");
    return { ok: true, mode: "live" };
  } catch (error) {
    return { ok: false, mode: "error", detail: error.message };
  }
}
