import { config, connectorEnabled } from "./config.js";
import { gatewayFetch } from "./gateway.js";

export function deepgramConfigured() {
  return connectorEnabled(config.deepgram.connectionId);
}

export async function transcribeAudio(buffer, contentType = "audio/webm") {
  if (!deepgramConfigured()) {
    throw new Error("Deepgram is not configured");
  }
  const response = await gatewayFetch(
    config.deepgram.provider,
    config.deepgram.connectionId,
    "v1/listen?model=nova-3&smart_format=true&punctuate=true",
    {
      method: "POST",
      headers: { "Content-Type": contentType || "application/octet-stream" },
      body: buffer,
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Deepgram listen failed: HTTP ${response.status}`);
  }
  const transcript =
    data?.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || "";
  return { transcript, raw: data };
}

export async function speakText(text) {
  if (!deepgramConfigured()) return null;
  const response = await gatewayFetch(
    config.deepgram.provider,
    config.deepgram.connectionId,
    "v1/speak?model=aura-2-thalia-en&encoding=mp3",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }
  );
  if (!response.ok) {
    const fallback = await gatewayFetch(
      config.deepgram.provider,
      config.deepgram.connectionId,
      "v1/speak?model=aura-2-thalia-en&encoding=linear16&container=wav",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      }
    );
    if (!fallback.ok) {
      throw new Error(`Deepgram speak failed: HTTP ${response.status}`);
    }
    return {
      contentType: fallback.headers.get("content-type") || "audio/wav",
      buffer: Buffer.from(await fallback.arrayBuffer()),
    };
  }
  return {
    contentType: response.headers.get("content-type") || "audio/mpeg",
    buffer: Buffer.from(await response.arrayBuffer()),
  };
}
