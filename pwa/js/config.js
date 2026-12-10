// "mock:" usa o mock embutido (js/mock-api.js). Para a RecebeAPI, use o endpoint de envio,
// por exemplo "https://api.exemplo.com.br/v1/encomendas"; as demais rotas são derivadas dele.
export const API_URL = "mock:";
export const MIN_BRIGHTNESS = 40;
export const MAX_BRIGHTNESS = 220;
// Nitidez mínima (variância do laplaciano, ver quality.js). No teste com um Galaxy S20 FE, as fotos
// legíveis ficaram entre 773 e 1771; uma tremida, sem texto lido, em 328; as de lente de foco fixo, 97–151.
export const MIN_SHARPNESS = 400;
export const MAX_QUEUE_SIZE = 20;
export const REQUEST_TIMEOUT_MS = 30_000;
export const RETRY_BASE_DELAY_MS = 2_000;
export const RETRY_MAX_DELAY_MS = 5 * 60_000;
export const SYNC_LOCK_TTL_MS = 45_000;
export const SYNC_LOCK_HEARTBEAT_MS = 10_000;

// Lado maior da foto enviada. A RecebeAPI reduz a 3000 px antes da leitura e aceita até 10 MiB.
export const PHOTO_MAX_SIDE = 4000;
export const PHOTO_MAX_BYTES = 9 * 1024 * 1024;

const DEVICE_KEY_STORAGE = "scanentrega-chave-aparelho";

/** Whether the app talks to a real API instead of the built-in mock. */
export function usesRealApi() {
  return !API_URL.startsWith("mock:");
}

/**
 * Resolves an API route relative to API_URL (".../v1/encomendas" → ".../v1/<path>").
 * @param {string} path
 * @returns {string}
 */
export function apiUrl(path) {
  return new URL(path, API_URL).href;
}

/**
 * Returns the device key saved on this browser, if any.
 * The RecebeAPI issues one key per device (profile "pwa"); it expires and can be revoked.
 * @returns {string | null}
 */
export function getDeviceKey() {
  try {
    return localStorage.getItem(DEVICE_KEY_STORAGE);
  } catch {
    return null;
  }
}

/**
 * Saves or removes (empty value) the device key.
 * @param {string} key
 */
export function setDeviceKey(key) {
  const value = key.trim();
  if (value) localStorage.setItem(DEVICE_KEY_STORAGE, value);
  else localStorage.removeItem(DEVICE_KEY_STORAGE);
}

/**
 * Random UUID v4, also outside secure contexts where crypto.randomUUID is missing.
 * @returns {string}
 */
export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Sem provedor registrado pela aplicação hospedeira, usa a chave do aparelho salva neste navegador.
let tokenProvider = () => getDeviceKey();

/**
 * Registers the host application's token provider without embedding a secret.
 * The provider may return a token string or null.
 * @param {() => string | null | Promise<string | null>} provider
 */
export function setTokenProvider(provider) {
  if (typeof provider !== "function") {
    throw new TypeError("O provedor de token precisa ser uma função.");
  }
  tokenProvider = provider;
}

/**
 * Returns request headers; multipart Content-Type is intentionally omitted.
 * @returns {Promise<Headers>}
 */
export async function getAuthHeaders() {
  const headers = new Headers();
  if (!tokenProvider) return headers;

  const token = await tokenProvider();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}
