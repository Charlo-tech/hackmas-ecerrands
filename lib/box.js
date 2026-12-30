import { config, connectorEnabled } from "./config.js";
import { gatewayFetch, gatewayJson } from "./gateway.js";

export function boxConfigured() {
  return connectorEnabled(config.box.connectionId);
}

async function boxJson(apiPath, options = {}) {
  return gatewayJson(config.box.provider, config.box.connectionId, apiPath, options);
}

async function findChildFolder(parentId, name) {
  const data = await boxJson(`2.0/folders/${parentId}/items?limit=200&fields=id,name,type`);
  const entries = data?.entries || [];
  return entries.find((entry) => entry.type === "folder" && entry.name === name) || null;
}

async function createFolder(parentId, name) {
  try {
    return await boxJson("2.0/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, parent: { id: String(parentId) } }),
    });
  } catch (error) {
    if (error.status === 409) {
      const existing = await findChildFolder(parentId, name);
      if (existing) return existing;
    }
    throw error;
  }
}

export async function ensureOrderFolder(orderId) {
  const day = new Date().toISOString().slice(0, 10);
  const root = await createFolder(config.box.parentFolderId, "EcErrands");
  const dayFolder = await createFolder(root.id, day);
  const orderFolder = await createFolder(dayFolder.id, orderId);
  return orderFolder;
}

export async function uploadBoxFile(folderId, filename, bytes, contentType) {
  const form = new FormData();
  form.append(
    "attributes",
    JSON.stringify({ name: filename, parent: { id: String(folderId) } })
  );
  form.append("file", new Blob([bytes], { type: contentType }), filename);
  const response = await gatewayFetch(
    config.box.provider,
    config.box.connectionId,
    "upload/files/content",
    { method: "POST", body: form }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Box upload failed: HTTP ${response.status}`);
  }
  const file = data?.entries?.[0] || data;
  return {
    id: file.id,
    name: file.name || filename,
    url: file.id ? `https://app.box.com/file/${file.id}` : null,
  };
}

export async function probeBox() {
  if (!boxConfigured()) return { ok: false, mode: "fallback" };
  try {
    await boxJson(`2.0/folders/${config.box.parentFolderId}?fields=id,name`);
    return { ok: true, mode: "live" };
  } catch (error) {
    return { ok: false, mode: "error", detail: error.message };
  }
}
