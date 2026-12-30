import { connectorEnabled, gatewayUrl } from "./config.js";

export class ConnectorError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function gatewayFetch(provider, connectionId, apiPath, options = {}) {
  if (!connectorEnabled(connectionId)) {
    throw new ConnectorError(`${provider} connector is not configured`, 0, null);
  }
  const url = gatewayUrl(provider, connectionId, apiPath);
  const headers = { ...(options.headers || {}) };
  // The Sprite gateway identifies the caller and attaches the stored credential.
  delete headers.Authorization;
  delete headers.authorization;
  const response = await fetch(url, { ...options, headers });
  return response;
}

export async function gatewayJson(provider, connectionId, apiPath, options = {}) {
  const response = await gatewayFetch(provider, connectionId, apiPath, options);
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    throw new ConnectorError(
      `${provider} ${apiPath} failed: HTTP ${response.status}`,
      response.status,
      body
    );
  }
  return body;
}
