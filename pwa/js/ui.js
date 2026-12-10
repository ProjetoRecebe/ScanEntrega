import { describeReasons, unitLabel } from "./api.js";

const objectUrls = new Map();

function photoLabel(photo) {
  if (photo.status === "enviando") return "Enviando…";
  if (photo.status === "erro") return `Erro${photo.lastError ? `: ${photo.lastError}` : ""}`;
  if (photo.status === "confirmacao") {
    const reasons = describeReasons(photo.result?.reasons);
    return `Conferir${reasons ? `: ${reasons}` : ""}`;
  }
  if (photo.status === "falhou") {
    return `Etiqueta não lida${photo.result?.message ? `: ${photo.result.message}` : ""}`;
  }
  return photo.unitId ? "Pendente (com unidade informada)" : "Pendente";
}

function suggestionText(suggestion) {
  if (!suggestion) return "";
  const parts = [
    suggestion.unit_identifier ? unitLabel({ identifier: suggestion.unit_identifier, block: suggestion.unit_block }) : null,
    suggestion.recipient_name,
    suggestion.tracking_code,
  ].filter(Boolean);
  return parts.length ? `Sugestão: ${parts.join(" · ")}` : "Sem sugestão de unidade ou destinatário.";
}

function actionButton(text, label, onClick, disabled = false) {
  const button = document.createElement("button");
  button.className = "photo-action";
  button.type = "button";
  button.textContent = text;
  button.disabled = disabled;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", onClick);
  return button;
}

/**
 * Renders thumbnails and revokes URLs for records no longer in the queue.
 * @param {Array<Object>} photos
 * @param {{
 *   onRemove: (id: number) => void,
 *   onRetry: (id: number) => void,
 *   onReview: (id: number) => void,
 *   onInformUnit: (id: number) => void,
 * }} actions
 */
export function renderPhotos(photos, actions) {
  const list = document.querySelector("#photo-list");
  const empty = document.querySelector("#empty-queue");
  const queueCount = document.querySelector("#queue-count");
  const sendButton = document.querySelector("#send-button");
  const clearButton = document.querySelector("#clear-button");
  if (!list || !empty || !queueCount || !sendButton || !clearButton) {
    throw new Error("A interface da fila está incompleta.");
  }

  const ids = new Set(photos.map((photo) => photo.id));
  for (const [id, url] of objectUrls) {
    if (!ids.has(id)) {
      URL.revokeObjectURL(url);
      objectUrls.delete(id);
    }
  }

  list.replaceChildren();
  empty.hidden = photos.length > 0;
  queueCount.textContent = `${photos.length} ${photos.length === 1 ? "foto" : "fotos"}`;

  const pendingCount = photos.filter((photo) => photo.status === "pendente").length;
  const busy = photos.some((photo) => photo.status === "enviando");
  sendButton.textContent = `Enviar (${pendingCount})`;
  sendButton.disabled = pendingCount === 0 || busy;
  // O envio é automático; o botão só aparece para retomar fotos que ficaram na fila.
  sendButton.hidden = pendingCount === 0;
  clearButton.disabled = photos.length === 0 || busy;

  // As que pedem ação do porteiro vêm primeiro, na ordem em que foram tiradas.
  const needsAction = (photo) => photo.status === "confirmacao" || photo.status === "falhou";
  const ordered = [...photos.filter(needsAction), ...photos.filter((photo) => !needsAction(photo))];
  for (const photo of ordered) {
    let url = objectUrls.get(photo.id);
    if (!url) {
      url = URL.createObjectURL(photo.blob);
      objectUrls.set(photo.id, url);
    }

    const card = document.createElement("article");
    const needsReview = photo.status === "confirmacao" || photo.status === "falhou";
    card.className = `photo-card${photo.status === "erro" ? " is-error" : ""}${needsReview ? " is-review" : ""}`;
    const image = document.createElement("img");
    image.src = url;
    image.alt = `Foto capturada ${new Date(photo.timestamp).toLocaleString("pt-BR")}`;
    image.loading = "lazy";

    const label = document.createElement("div");
    label.className = "photo-card-label";
    label.textContent = photoLabel(photo);
    if (photo.lastError) label.title = photo.lastError;
    if (photo.status === "confirmacao") {
      const suggestion = document.createElement("span");
      suggestion.className = "photo-card-suggestion";
      suggestion.textContent = suggestionText(photo.result?.suggestion);
      label.append(document.createElement("br"), suggestion);
    }

    const actionsElement = document.createElement("div");
    actionsElement.className = "photo-card-actions";
    if (photo.status === "erro") {
      actionsElement.append(actionButton(
        "Tentar", "Tentar enviar esta foto novamente", () => actions.onRetry(photo.id), busy,
      ));
    }
    if (photo.status === "confirmacao") {
      actionsElement.append(actionButton(
        "Conferir", "Conferir a leitura e registrar a encomenda", () => actions.onReview(photo.id),
      ));
    }
    if (photo.status === "falhou") {
      actionsElement.append(actionButton(
        "Informar unidade", "Informar a unidade e reenviar esta foto", () => actions.onInformUnit(photo.id), busy,
      ));
    }

    const removeButton = document.createElement("button");
    removeButton.className = "photo-action photo-action-remove";
    removeButton.type = "button";
    removeButton.textContent = "Remover";
    removeButton.disabled = photo.status === "enviando";
    removeButton.setAttribute("aria-label", "Remover esta foto da fila");
    removeButton.addEventListener("click", () => actions.onRemove(photo.id));
    actionsElement.append(removeButton);

    card.append(image, label, actionsElement);
    list.append(card);
  }
}

/**
 * Updates the accessible live status message.
 * @param {string} message
 */
export function setStatus(message) {
  const status = document.querySelector("#app-status");
  if (!status) throw new Error("A área de status não foi encontrada.");
  status.textContent = message;
  // Com a câmera em tela cheia, o status da página fica escondido: repete-o sobre a câmera.
  const feedback = document.querySelector("#capture-feedback");
  if (feedback) feedback.textContent = message;
}

/**
 * Updates online/offline presentation.
 */
export function updateConnectionStatus() {
  const indicator = document.querySelector("#network-status");
  if (!indicator) throw new Error("O indicador de conexão não foi encontrado.");
  const online = navigator.onLine;
  indicator.textContent = online ? "Online" : "Offline";
  indicator.classList.toggle("is-offline", !online);
  indicator.setAttribute("aria-label", online ? "Conectado" : "Sem conexão");
}

/**
 * Updates the camera helper text.
 * @param {string} message
 */
export function setCameraMessage(message) {
  const element = document.querySelector("#camera-message");
  if (!element) throw new Error("A área de mensagem da câmera não foi encontrada.");
  element.textContent = message;
}

/**
 * Sets the enabled state of the capture button.
 * @param {boolean} enabled
 */
export function setCaptureEnabled(enabled) {
  const button = document.querySelector("#capture-button");
  if (!button) throw new Error("O botão de captura não foi encontrado.");
  button.disabled = !enabled;
}

/**
 * Displays or clears the queue-limit warning.
 * @param {string} [message]
 */
export function setQueueWarning(message = "") {
  const element = document.querySelector("#queue-warning");
  if (!element) throw new Error("A área de aviso da fila não foi encontrada.");
  element.textContent = message;
  element.hidden = !message;
}

/**
 * Shows the secure-context warning when camera/PWA APIs are unavailable.
 */
export function checkSecureContext() {
  const warning = document.querySelector("#secure-context-warning");
  if (!warning) throw new Error("O aviso de contexto seguro não foi encontrado.");
  warning.hidden = Boolean(window.isSecureContext);
}
