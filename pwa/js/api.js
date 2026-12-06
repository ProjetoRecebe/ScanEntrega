import { REQUEST_TIMEOUT_MS, apiUrl, getAuthHeaders } from "./config.js";

/** Error returned by the API, with the HTTP status and the parsed body when available. */
export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {number} status
   * @param {unknown} body
   */
  constructor(message, status, body) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

const REASONS = {
  low_confidence: "leitura com baixa confiança",
  conflicting_readings: "leituras divergentes",
  unit_not_identified: "unidade não identificada",
  recipient_not_identified: "destinatário não identificado",
  recipient_not_in_unit: "destinatário não mora na unidade",
};

/**
 * Translates the API reasons for a human confirmation.
 * @param {string[] | undefined} reasons
 * @returns {string}
 */
export function describeReasons(reasons) {
  return (reasons ?? []).map((reason) => REASONS[reason] ?? reason).join("; ");
}

/**
 * Formats a unit as shown to the doorman.
 * @param {{ identifier?: string | null, block?: string | null }} unit
 * @returns {string}
 */
export function unitLabel(unit) {
  if (!unit?.identifier) return "";
  return unit.block ? `${unit.identifier} – bloco ${unit.block}` : unit.identifier;
}

function errorMessage(status, body) {
  const detail = body?.detail;
  if (typeof detail === "string") return detail;
  if (detail?.message) {
    const reasons = describeReasons(detail.reasons);
    return reasons ? `${detail.message} (${reasons})` : detail.message;
  }
  if (Array.isArray(detail)) return "Dados inválidos.";
  return `Falha na API (HTTP ${status}).`;
}

async function request(path, { method = "GET", json } = {}) {
  const headers = await getAuthHeaders();
  if (json !== undefined) headers.set("Content-Type", "application/json");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      headers,
      body: json === undefined ? undefined : JSON.stringify(json),
      signal: controller.signal,
    });
  } catch (error) {
    throw new ApiError(
      error.name === "AbortError" ? "Tempo limite excedido." : "Falha de rede. Verifique a conexão.",
      0,
      null,
    );
  } finally {
    clearTimeout(timeout);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = response.status === 401
      ? "Chave do aparelho ausente, inválida ou vencida."
      : errorMessage(response.status, body);
    throw new ApiError(message, response.status, body);
  }
  return body;
}

/** @returns {Promise<Array<{ id: string, identifier: string, block: string | null }>>} */
export function listUnits() {
  return request("unidades");
}

/**
 * Active residents of a unit, without phone numbers.
 * @param {string} unitId
 * @returns {Promise<Array<{ id: string, name: string }>>}
 */
export function listResidents(unitId) {
  return request(`unidades/${encodeURIComponent(unitId)}/moradores`);
}

/**
 * @param {string} processingId
 * @returns {Promise<Object>} Same format as the photo upload result.
 */
export function getProcessing(processingId) {
  return request(`processamentos/${encodeURIComponent(processingId)}`);
}

/**
 * Confirms or corrects a pending reading; registers the package on success.
 * @param {string} processingId
 * @param {{ unitId: string, recipientId: string }} data
 * @returns {Promise<Object>}
 */
export function confirmProcessing(processingId, { unitId, recipientId }) {
  return request(`processamentos/${encodeURIComponent(processingId)}/confirmacao`, {
    method: "POST",
    json: { unit_id: unitId, recipient_id: recipientId },
  });
}
