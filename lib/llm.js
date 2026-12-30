import { config, connectorEnabled } from "./config.js";
import { gatewayJson } from "./gateway.js";
import { mergeOrder, parseOrder } from "./parser.js";

const SYSTEM = `You extract Nairobi parcel-courier orders for EcErrands.
Return ONLY JSON with keys:
pickup, dropoff, pickupTime, size, recipient, phone, notes.
size must be small, medium, large, or null.
pickupTime should be HH:MM 24h, ASAP, or null.
Use null for unknown fields. Do not invent a phone number.`;

function extractJson(text) {
  if (!text) return null;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function chatOpenAICompatible(url, model, messages, extraHeaders = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify({ model, temperature: 0, messages }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`LLM HTTP ${response.status}`);
  return data?.choices?.[0]?.message?.content || "";
}

export function llmMode() {
  if (config.demoMode) return { provider: "rules", mode: "fallback" };
  if (connectorEnabled(config.llm.openaiConnectionId)) {
    return { provider: "openai-connector", mode: "live" };
  }
  if (connectorEnabled(config.llm.anthropicConnectionId)) {
    return { provider: "anthropic-connector", mode: "live" };
  }
  if (connectorEnabled(config.llm.openrouterConnectionId)) {
    return { provider: "openrouter-connector", mode: "live" };
  }
  if (config.llm.openaiBaseUrl && config.llm.openaiApiKey) {
    return { provider: "openai-compatible", mode: "env" };
  }
  return { provider: "rules", mode: "fallback" };
}

async function complete(userText, draft) {
  const messages = [
    { role: "system", content: SYSTEM },
    {
      role: "user",
      content: `Current draft: ${JSON.stringify(draft || {})}\nUtterance: ${userText}`,
    },
  ];

  if (connectorEnabled(config.llm.openaiConnectionId)) {
    const data = await gatewayJson("openai", config.llm.openaiConnectionId, "v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.llm.model, temperature: 0, messages }),
    });
    return data?.choices?.[0]?.message?.content || "";
  }

  if (connectorEnabled(config.llm.anthropicConnectionId)) {
    const data = await gatewayJson("anthropic", config.llm.anthropicConnectionId, "v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: config.llm.anthropicModel,
        max_tokens: 400,
        system: SYSTEM,
        messages: [{ role: "user", content: messages[1].content }],
      }),
    });
    return data?.content?.map((part) => part.text).join("\n") || "";
  }

  if (connectorEnabled(config.llm.openrouterConnectionId)) {
    const data = await gatewayJson(
      "openrouter",
      config.llm.openrouterConnectionId,
      "api/v1/chat/completions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.llm.openrouterModel,
          temperature: 0,
          messages,
        }),
      }
    );
    return data?.choices?.[0]?.message?.content || "";
  }

  if (config.llm.openaiBaseUrl && config.llm.openaiApiKey) {
    return chatOpenAICompatible(
      `${config.llm.openaiBaseUrl}/chat/completions`,
      config.llm.openaiModel,
      messages,
      { Authorization: `Bearer ${config.llm.openaiApiKey}` }
    );
  }

  return null;
}

export async function extractOrder(text, draft) {
  const rules = parseOrder(text);
  try {
    const content = await complete(text, draft);
    const parsed = extractJson(content);
    if (parsed) {
      return {
        order: mergeOrder(mergeOrder(draft, rules), parsed),
        source: llmMode().provider,
      };
    }
  } catch {
    // Rule-based parser keeps the demo working with no model.
  }
  return { order: mergeOrder(draft, rules), source: "rules" };
}
