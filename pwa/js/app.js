import {
  API_URL,
  MAX_QUEUE_SIZE,
  getDeviceKey,
  setDeviceKey,
  usesRealApi,
} from "./config.js";
import {
  confirmProcessing,
  describeReasons,
  getProcessing,
  listResidents,
  listUnits,
  unitLabel,
} from "./api.js";
import { CameraController } from "./camera.js";
import {
  adicionarFoto,
  atualizarStatus,
  limparFila,
  listarFotos,
  recuperarEnviosInterrompidos,
  reenviarComUnidade,
  removerFoto,
  removerResolvida,
  tentarNovamente,
} from "./db.js";
import { assessImage } from "./quality.js";
import {
  getAssignedCondominiums,
  getDemoLocation,
  getDeviceLocation,
  loginDemo,
  validateMockLocation,
} from "./mock-workflow.js";
import { configurarSincronizacao, syncQueue } from "./sync.js";
import {
  checkSecureContext,
  renderPhotos,
  setCameraMessage,
  setCaptureEnabled,
  setQueueWarning,
  setStatus,
  updateConnectionStatus,
} from "./ui.js";

const loginForm = document.querySelector("#login-form");
const loginSection = document.querySelector("#login-section");
const workflowSection = document.querySelector("#workflow-section");
const queueSection = document.querySelector("#queue-section");
const employeeEmail = document.querySelector("#employee-email");
const employeePassword = document.querySelector("#employee-password");
const employeeName = document.querySelector("#employee-name");
const condominiumSelect = document.querySelector("#condominium-select");
const condominiumDetail = document.querySelector("#condominium-detail");
const locationMode = document.querySelector("#location-mode");
const validateLocationButton = document.querySelector("#validate-location-button");
const locationResult = document.querySelector("#location-result");
const captureStep = document.querySelector("#capture-step");
const startCameraButton = document.querySelector("#start-camera-button");
const cameraPanel = document.querySelector("#camera-panel");
const captureControls = document.querySelector("#capture-controls");
const stopCameraButton = document.querySelector("#stop-camera-button");
const video = document.querySelector("#camera-video");
const canvas = document.querySelector("#capture-canvas");
const captureButton = document.querySelector("#capture-button");
const sendButton = document.querySelector("#send-button");
const clearButton = document.querySelector("#clear-button");
const logoutButton = document.querySelector("#logout-button");
const updateButton = document.querySelector("#update-button");
const deviceKeyPanel = document.querySelector("#device-key-panel");
const deviceKeyForm = document.querySelector("#device-key-form");
const deviceKeyInput = document.querySelector("#device-key-input");
const deviceKeyState = document.querySelector("#device-key-state");
const deviceKeyRemove = document.querySelector("#device-key-remove");
const reviewDialog = document.querySelector("#review-dialog");
const reviewForm = document.querySelector("#review-form");
const reviewTitle = document.querySelector("#review-title");
const reviewPhoto = document.querySelector("#review-photo");
const reviewReasons = document.querySelector("#review-reasons");
const reviewQueue = document.querySelector("#review-queue");
const reviewUnit = document.querySelector("#review-unit");
const reviewRecipient = document.querySelector("#review-recipient");
const reviewRecipientLabel = document.querySelector("#review-recipient-label");
const reviewError = document.querySelector("#review-error");
const reviewSubmit = document.querySelector("#review-submit");
const reviewCancel = document.querySelector("#review-cancel");
const reviewPhotoButton = document.querySelector("#review-photo-button");
const captureReviewButton = document.querySelector("#capture-review-button");
const cameraFeedback = document.querySelector("#capture-feedback");
const photoViewer = document.querySelector("#photo-viewer");
const photoViewerFrame = document.querySelector("#photo-viewer-frame");
const photoViewerImage = document.querySelector("#photo-viewer-image");
const photoViewerZoom = document.querySelector("#photo-viewer-zoom");
const photoViewerClose = document.querySelector("#photo-viewer-close");
if (
  !deviceKeyPanel || !deviceKeyForm || !deviceKeyInput || !deviceKeyState || !deviceKeyRemove
  || !reviewDialog || !reviewForm || !reviewTitle || !reviewPhoto || !reviewReasons || !reviewQueue || !reviewUnit
  || !reviewRecipient || !reviewRecipientLabel || !reviewError || !reviewSubmit || !reviewCancel
  || !reviewPhotoButton || !captureReviewButton || !cameraFeedback || !photoViewer || !photoViewerFrame
  || !photoViewerImage || !photoViewerZoom || !photoViewerClose
) {
  throw new Error("A interface do ScanEntrega está incompleta.");
}
if (
  !loginForm || !loginSection || !workflowSection || !queueSection
  || !employeeEmail || !employeePassword || !employeeName || !condominiumSelect
  || !condominiumDetail || !locationMode || !validateLocationButton || !locationResult
  || !captureStep || !startCameraButton || !cameraPanel || !captureControls
  || !stopCameraButton || !video || !canvas || !captureButton || !sendButton
  || !clearButton || !logoutButton || !updateButton
) {
  throw new Error("A interface do ScanEntrega está incompleta.");
}

function createBatchId() {
  const key = "scanentrega-batch-id";
  try {
    const stored = sessionStorage.getItem(key);
    if (stored) return stored;
    const id = crypto.randomUUID?.() ?? `batch-${Date.now()}-${Math.random()}`;
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    return crypto.randomUUID?.() ?? `batch-${Date.now()}-${Math.random()}`;
  }
}

const batchId = createBatchId();
let employee = null;
let assignedCondominiums = [];
let currentCondominium = null;
let validatedLocation = null;
let locationValidationId = 0;
let cameraReady = false;
let cameraActive = false;
let serviceWorkerRegistration = null;
let reloadingForUpdate = false;
let hadServiceWorkerController = Boolean(navigator.serviceWorker?.controller);
// Foto que pede ação do porteiro, oferecida pelo botão "Conferir agora" sobre a câmera.
let captureReviewTarget = null;
// Fotos tremidas recusadas em seguida; a segunda é aceita.
let blurryInARow = 0;
// Ao encerrar a captura com fotos ainda em leitura, a conferência abre quando a primeira precisar.
let reviewWhenReady = false;
let openingReview = false;

function setCameraSessionClosed(message = "A câmera está fechada. Toque em Iniciar captura quando estiver pronto.") {
  cameraActive = false;
  cameraReady = false;
  cameraPanel.hidden = true;
  captureControls.hidden = true;
  document.body.classList.remove("is-capturing");
  captureReviewButton.hidden = true;
  captureReviewTarget = null;
  cameraFeedback.textContent = "";
  startCameraButton.hidden = !validatedLocation;
  startCameraButton.disabled = false;
  startCameraButton.textContent = "Iniciar captura";
  stopCameraButton.disabled = false;
  setCaptureEnabled(false);
  setCameraMessage(message);
}

const camera = new CameraController(video, canvas, (message) => {
  cameraReady = message === "Câmera pronta.";
  setCameraMessage(message);
  setCaptureEnabled(cameraReady && cameraActive);
  if (!cameraReady && message.startsWith("Câmera encerrada")) {
    setCameraSessionClosed(message);
    setStatus(message);
  } else if (!cameraReady && cameraActive) {
    setStatus(message);
  }
});

function selectedCondominium() {
  const condominium = assignedCondominiums.find((item) => item.id === condominiumSelect.value);
  if (!condominium) throw new Error("Selecione um condomínio autorizado para este funcionário.");
  return condominium;
}

function showCondominium(condominium) {
  currentCondominium = condominium;
  condominiumDetail.textContent =
    `Ponto de demonstração: ${condominium.latitude.toFixed(4)}, ${condominium.longitude.toFixed(4)} · raio ${condominium.radiusMeters} m.`;
}

async function refreshQueue() {
  const photos = await listarFotos();
  renderPhotos(photos, {
    onRemove: (id) => void handleRemove(id),
    onRetry: (id) => void handleRetry(id),
    onReview: (id) => void openReview(id, "confirmar"),
    onInformUnit: (id) => void openReview(id, "unidade"),
  });
  if (reviewWhenReady) void continuePendingReview(photos);
  // Leituras que chegam com a conferência aberta entram na contagem da fila.
  if (review && reviewDialog.open) showReviewQueue(countOtherReviews(photos, review.id));
  const remainingSlots = MAX_QUEUE_SIZE - photos.length;
  setQueueWarning(
    remainingSlots <= 0
      ? `Fila cheia (${MAX_QUEUE_SIZE} fotos). Envie ou remova fotos para continuar.`
      : "",
  );
}

function needsReview(photo) {
  return photo.status === "confirmacao" || photo.status === "falhou";
}

function inFlight(photo) {
  return photo.status === "enviando" || photo.status === "pendente";
}

function countOtherReviews(photos, id) {
  return photos.filter((item) => item.id !== id && needsReview(item)).length;
}

function showReviewQueue(others) {
  reviewQueue.textContent = others > 0 ? `Depois desta, mais ${others} para conferir.` : "";
  reviewQueue.hidden = others === 0;
}

/** Abre a conferência da foto mais antiga que precisa dela; false se não há nenhuma. */
async function openNextReview(photos = null) {
  if (openingReview || reviewDialog.open || cameraActive) return false;
  const next = (photos ?? await listarFotos()).find(needsReview);
  if (!next) return false;
  openingReview = true;
  try {
    await openReview(next.id, next.status === "confirmacao" ? "confirmar" : "unidade");
  } finally {
    openingReview = false;
  }
  return true;
}

async function continuePendingReview(photos) {
  if (!reviewWhenReady || cameraActive || reviewDialog.open || openingReview) return;
  if (photos.some(needsReview)) {
    reviewWhenReady = false;
    await openNextReview(photos);
  } else if (!photos.some(inFlight) || !navigator.onLine) {
    reviewWhenReady = false;
  }
}

/** Depois de encerrar a captura: confere as pendências, ou espera a leitura das fotos enviadas. */
async function reviewAfterCapture() {
  const photos = await listarFotos();
  if (await openNextReview(photos)) return;
  const reading = photos.filter(inFlight).length;
  if (reading > 0 && navigator.onLine) {
    reviewWhenReady = true;
    setStatus(`Aguardando a leitura de ${reading} ${reading === 1 ? "foto" : "fotos"}. Se precisar de conferência, ela abre sozinha.`);
  }
}

async function handleRemove(id) {
  try {
    const photo = (await listarFotos()).find((item) => item.id === id);
    if (
      (photo?.status === "confirmacao" || photo?.status === "falhou")
      && !window.confirm("A encomenda desta foto ainda não foi registrada. Remover mesmo assim?")
    ) return;
    await removerFoto(id);
    await refreshQueue();
    setStatus("Foto removida da fila.");
  } catch (error) {
    setStatus(error.message);
  }
}

async function handleRetry(id) {
  try {
    await tentarNovamente(id);
    await refreshQueue();
    setStatus("Foto pronta para uma nova tentativa.");
    if (navigator.onLine && employee) await syncQueue({ manual: true });
  } catch (error) {
    setStatus(`Não foi possível retomar a foto: ${error.message}`);
  }
}

function captureMetadata() {
  if (!employee || !currentCondominium || !validatedLocation?.approved) {
    throw new Error("Entre com uma conta e valide a localização antes de capturar.");
  }
  return {
    employeeId: employee.id,
    employeeName: employee.name,
    condominiumId: currentCondominium.id,
    condominiumName: currentCondominium.name,
    latitude: validatedLocation.latitude,
    longitude: validatedLocation.longitude,
    accuracyMeters: validatedLocation.accuracyMeters,
    distanceMeters: validatedLocation.distanceMeters,
    locationValidatedAt: validatedLocation.validatedAt,
    locationSource: validatedLocation.source,
    locationIsMock: validatedLocation.isMock,
  };
}

function signalCapture() {
  cameraPanel.classList.remove("is-flash");
  // Reinicia a animação do flash a cada foto.
  void cameraPanel.offsetWidth;
  cameraPanel.classList.add("is-flash");
  try {
    navigator.vibrate?.(60);
  } catch {
    // Sem vibração neste aparelho.
  }
}

function offerReview(id, mode) {
  captureReviewTarget = { id, mode };
  captureReviewButton.textContent = mode === "confirmar" ? "Conferir agora" : "Informar unidade agora";
  captureReviewButton.hidden = !cameraActive;
}

/** Mostra sobre a câmera o que aconteceu com a foto recém-enviada. */
async function showCaptureOutcome(id) {
  const photo = (await listarFotos()).find((item) => item.id === id);
  if (!photo) {
    setStatus(usesRealApi() ? "Encomenda registrada." : "Foto enviada.");
    return;
  }
  if (photo.status === "confirmacao") {
    const reasons = describeReasons(photo.result?.reasons);
    setStatus(`A leitura precisa de conferência${reasons ? `: ${reasons}` : ""}.`);
    offerReview(id, "confirmar");
  } else if (photo.status === "falhou") {
    setStatus("A etiqueta não foi lida. Informe a unidade ou tire outra foto.");
    offerReview(id, "unidade");
  } else if (photo.status === "erro") {
    setStatus(`A foto não foi aceita: ${photo.lastError ?? "falha no envio"}`);
  } else if (photo.lastError) {
    setStatus(`${photo.lastError} A foto continua na fila e será enviada depois.`);
  } else {
    setStatus("A foto está na fila e será enviada em seguida.");
  }
}

/** Envia a foto logo após a captura, sem esperar o porteiro tocar em Enviar. */
async function sendCaptured(id) {
  if (!navigator.onLine) {
    setStatus("Sem conexão. A foto ficou salva e será enviada quando a conexão voltar.");
    return;
  }
  if (!employee) return;
  setStatus("Foto capturada. Enviando…");
  try {
    // Outro envio em andamento só leva as fotos que já estavam na fila quando começou.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      // manual: a foto nova vai agora, mesmo com outra da fila aguardando nova tentativa.
      const result = await syncQueue({ manual: true });
      if (!result.locked) break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    await showCaptureOutcome(id);
  } catch (error) {
    setStatus(`Falha no envio: ${error.message}. A foto continua na fila.`);
  }
}

async function handleCapture() {
  if (!cameraReady || !validatedLocation?.approved) return;
  setCaptureEnabled(false);
  captureButton.textContent = "Capturando…";
  captureReviewButton.hidden = true;
  captureReviewTarget = null;
  try {
    const captureEmployee = employee;
    const captureCondominium = selectedCondominium();
    const captureMode = locationMode.value;
    locationResult.textContent = "Confirmando a localização desta captura…";
    let currentLocation;
    try {
      currentLocation = captureMode === "gps"
        ? await getDeviceLocation()
        : getDemoLocation(captureCondominium, captureMode);
    } catch (error) {
      if (employee !== captureEmployee) return;
      validatedLocation = null;
      captureStep.hidden = true;
      locationResult.className = "location-result is-rejected";
      locationResult.textContent = `Não foi possível confirmar a localização desta foto: ${error.message}`;
      camera.stop();
      setCameraSessionClosed();
      setStatus(`Captura bloqueada: ${error.message}`);
      return;
    }
    if (
      employee !== captureEmployee
      || !cameraActive
      || !cameraReady
      || condominiumSelect.value !== captureCondominium.id
      || locationMode.value !== captureMode
    ) return;

    const latestValidation = validateMockLocation(captureCondominium, currentLocation);
    if (!latestValidation.approved) {
      validatedLocation = null;
      captureStep.hidden = true;
      locationResult.className = "location-result is-rejected";
      locationResult.textContent = `Captura bloqueada: ${latestValidation.reason}`;
      camera.stop();
      setCameraSessionClosed();
      setStatus("Local não confirmado para esta foto. Valide novamente antes de continuar.");
      return;
    }

    validatedLocation = latestValidation;
    locationResult.className = "location-result is-approved";
    locationResult.textContent = `Local confirmado para esta foto: ${latestValidation.reason}${latestValidation.isMock ? " (local simulado)" : ""}`;
    const photo = await camera.capture();
    if (!photo) return;
    const quality = await assessImage(photo.blob);
    const blurry = quality.accepted === false && quality.sharpness !== null;
    if (!quality.accepted && !(blurry && blurryInARow >= 1)) {
      if (blurry) {
        blurryInARow += 1;
        setStatus("A foto saiu tremida ou fora de foco. Segure firme, toque na etiqueta para focar e tire de novo.");
      } else {
        setStatus(`Foto inadequada. Ajuste a luz/posição e tente novamente (${quality.reason}).`);
      }
      return;
    }
    // Duas tremidas seguidas: aceita a segunda, para um alarme falso não travar a captura.
    blurryInARow = 0;

    const id = await adicionarFoto(photo.blob, batchId, {
      ...captureMetadata(),
      photoWidth: photo.width,
      photoHeight: photo.height,
      photoSource: photo.source,
    });
    signalCapture();
    await refreshQueue();
    const size = photo.width ? ` (${photo.width}×${photo.height})` : "";
    setStatus(`Foto capturada${size} e salva na fila com os dados do funcionário e da localização.`);
    // Não espera o envio: o porteiro pode fotografar a próxima etiqueta enquanto esta sobe.
    void sendCaptured(id);
  } catch (error) {
    setStatus(`Não foi possível capturar a foto: ${error.message}`);
  } finally {
    captureButton.textContent = "Tirar foto";
    setCaptureEnabled(cameraReady && cameraActive);
  }
}

async function handleLogin(event) {
  event.preventDefault();
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    employee = await loginDemo(employeeEmail.value, employeePassword.value);
    assignedCondominiums = getAssignedCondominiums(employee.id);
    if (assignedCondominiums.length === 0) {
      throw new Error("Este funcionário não possui condomínios autorizados.");
    }
    employeeName.textContent = employee.name;
    condominiumSelect.replaceChildren(...assignedCondominiums.map((condominium) => {
      const option = document.createElement("option");
      option.value = condominium.id;
      option.textContent = condominium.name;
      return option;
    }));
    showCondominium(assignedCondominiums[0]);
    loginSection.hidden = true;
    workflowSection.hidden = false;
    queueSection.hidden = false;
    captureStep.hidden = true;
    locationResult.className = "location-result";
    locationResult.textContent = "Confirme sua presença antes de iniciar uma captura.";
    employeePassword.value = "";
    await refreshQueue();
    setStatus(`Sessão demo iniciada como ${employee.name}. Valide o local para continuar.`);
    if (navigator.onLine) {
      void syncQueue().catch((error) => setStatus(`Falha ao sincronizar: ${error.message}`));
    }
  } catch (error) {
    employee = null;
    setStatus(`Não foi possível entrar: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function handleLocationValidation() {
  if (!employee) {
    setStatus("Entre com uma conta de demonstração antes de validar o local.");
    return;
  }
  const validationId = ++locationValidationId;
  const employeeId = employee.id;
  const mode = locationMode.value;
  validateLocationButton.disabled = true;
  validatedLocation = null;
  captureStep.hidden = true;
  if (cameraActive) {
    camera.stop();
    setCameraSessionClosed();
  }
  locationResult.className = "location-result";
  locationResult.textContent = "Verificando localização…";

  try {
    const condominium = selectedCondominium();
    const location = mode === "gps"
      ? await getDeviceLocation()
      : getDemoLocation(condominium, mode);
    if (
      validationId !== locationValidationId
      || employee?.id !== employeeId
      || condominiumSelect.value !== condominium.id
      || locationMode.value !== mode
    ) return;
    const result = validateMockLocation(condominium, location);
    locationResult.textContent = `${result.approved ? "Aprovado" : "Não aprovado"}: ${result.reason}${result.isMock ? " (local simulado)" : ""}`;
    locationResult.classList.add(result.approved ? "is-approved" : "is-rejected");
    if (result.approved) {
      validatedLocation = result;
      captureStep.hidden = false;
      setCameraSessionClosed();
      startCameraButton.disabled = !window.isSecureContext;
      setStatus("Local demo confirmado. A câmera só abre quando você toca em Iniciar captura.");
    } else {
      setStatus(result.reason);
    }
  } catch (error) {
    if (validationId !== locationValidationId) return;
    locationResult.textContent = error.message;
    locationResult.classList.add("is-rejected");
    setStatus(`Não foi possível validar o local: ${error.message}`);
  } finally {
    if (validationId === locationValidationId) validateLocationButton.disabled = false;
  }
}

function handleLogout() {
  locationValidationId += 1;
  reviewWhenReady = false;
  camera.stop();
  validatedLocation = null;
  employee = null;
  assignedCondominiums = [];
  currentCondominium = null;
  setCameraSessionClosed();
  workflowSection.hidden = true;
  queueSection.hidden = true;
  loginSection.hidden = false;
  locationResult.className = "location-result";
  locationResult.textContent = "Confirme sua presença antes de iniciar uma captura.";
  setStatus("Sessão encerrada. Entre novamente para continuar.");
}

async function handleClearQueue() {
  if (!window.confirm("Remover as fotos pendentes e com erro deste lote?")) return;
  try {
    const removed = await limparFila();
    await refreshQueue();
    setStatus(`${removed} foto(s) removida(s). Envios em andamento foram mantidos.`);
  } catch (error) {
    setStatus(`Não foi possível limpar a fila: ${error.message}`);
  }
}

async function handleStartCamera() {
  if (!validatedLocation?.approved || !window.isSecureContext) {
    setStatus("Valide o local e use HTTPS antes de abrir a câmera.");
    return;
  }
  reviewWhenReady = false;
  startCameraButton.disabled = true;
  startCameraButton.textContent = "Abrindo câmera…";
  stopCameraButton.disabled = true;
  cameraPanel.hidden = false;
  captureControls.hidden = false;
  document.body.classList.add("is-capturing");
  cameraFeedback.textContent = "";
  cameraActive = true;
  const started = await camera.start();
  if (started) {
    stopCameraButton.disabled = false;
    startCameraButton.hidden = true;
    setStatus(camera.autofocus === false
      ? "Câmera ativa, mas sem foco automático: mantenha a etiqueta a uns 30 cm. Cada foto é enviada assim que é tirada."
      : "Câmera ativa. Toque na imagem para focar; cada foto é enviada assim que é tirada.");
  } else {
    setCameraSessionClosed();
  }
}

function handleStopCamera() {
  camera.stop();
  setCameraSessionClosed();
  setStatus("Captura encerrada. A câmera foi desligada.");
}

function showDeviceKeyState() {
  deviceKeyPanel.hidden = !usesRealApi();
  const saved = Boolean(getDeviceKey());
  deviceKeyState.textContent = saved
    ? "Há uma chave salva neste aparelho. Para trocá-la, cole a nova e salve."
    : "Nenhuma chave salva. Peça ao responsável pela RecebeAPI uma chave do perfil pwa para este aparelho.";
  deviceKeyRemove.disabled = !saved;
  if (!saved && usesRealApi()) deviceKeyPanel.open = true;
}

function handleSaveDeviceKey(event) {
  event.preventDefault();
  if (!deviceKeyInput.value.trim()) {
    setStatus("Cole a chave do aparelho antes de salvar.");
    return;
  }
  try {
    setDeviceKey(deviceKeyInput.value);
  } catch (error) {
    setStatus(`Não foi possível salvar a chave: ${error.message}`);
    return;
  }
  deviceKeyInput.value = "";
  deviceKeyPanel.open = false;
  showDeviceKeyState();
  setStatus("Chave do aparelho salva.");
  if (navigator.onLine && employee) {
    void syncQueue({ manual: true }).catch((error) => setStatus(`Falha no envio: ${error.message}`));
  }
}

function handleRemoveDeviceKey() {
  if (!window.confirm("Remover a chave deste aparelho? Os envios ficarão pausados até salvar outra.")) return;
  setDeviceKey("");
  showDeviceKeyState();
  setStatus("Chave do aparelho removida.");
}

function requireDeviceKey(message) {
  setStatus(message);
  if (usesRealApi()) deviceKeyPanel.open = true;
}

// Conferência de uma leitura pendente ("confirmar") ou reenvio com a unidade ("unidade").
let review = null;

function option(value, text, selected = false) {
  const element = document.createElement("option");
  element.value = value;
  element.textContent = text;
  element.selected = selected;
  return element;
}

function showReviewError(message) {
  reviewError.textContent = message;
  reviewError.hidden = !message;
}

async function loadResidents(unitId, selectedId = null) {
  reviewRecipient.replaceChildren(option("", unitId ? "Carregando moradores…" : "Escolha a unidade primeiro"));
  reviewRecipient.disabled = true;
  if (!unitId) return;
  const residents = await listResidents(unitId);
  if (review?.unitId !== unitId) return;
  reviewRecipient.replaceChildren(
    option("", residents.length ? "Selecione o destinatário" : "Nenhum morador ativo nesta unidade"),
    ...residents.map((resident) => option(resident.id, resident.name, resident.id === selectedId)),
  );
  reviewRecipient.disabled = residents.length === 0;
}

async function openReview(id, mode) {
  const photos = await listarFotos();
  const photo = photos.find((item) => item.id === id);
  if (!photo || reviewDialog.open) return;
  reviewWhenReady = false;
  const others = countOtherReviews(photos, id);
  const suggestion = mode === "confirmar" ? photo.result?.suggestion ?? null : null;
  review = { id, mode, photo, unitId: suggestion?.unit_id ?? null, url: URL.createObjectURL(photo.blob) };
  reviewPhoto.src = review.url;
  reviewTitle.textContent = mode === "confirmar" ? "Conferir leitura" : "Informar a unidade";
  reviewReasons.textContent = mode === "confirmar"
    ? `A leitura precisa de conferência: ${describeReasons(photo.result?.reasons) || "confirme os dados"}.`
    : photo.result?.message ?? "A etiqueta não pôde ser lida. Informe a unidade para reenviar a foto.";
  showReviewQueue(others);
  reviewRecipient.hidden = mode !== "confirmar";
  reviewRecipientLabel.hidden = mode !== "confirmar";
  reviewRecipient.required = mode === "confirmar";
  reviewSubmit.textContent = mode === "confirmar" ? "Registrar encomenda" : "Reenviar com a unidade";
  reviewUnit.replaceChildren(option("", "Carregando unidades…"));
  reviewRecipient.replaceChildren();
  reviewSubmit.disabled = true;
  showReviewError("");
  reviewDialog.showModal();
  try {
    const units = await listUnits();
    if (review?.id !== id) return;
    reviewUnit.replaceChildren(
      option("", "Selecione a unidade"),
      ...units.map((unit) => option(unit.id, unitLabel(unit), unit.id === review.unitId)),
    );
    if (mode === "confirmar") await loadResidents(review.unitId, suggestion?.recipient_id ?? null);
    reviewSubmit.disabled = false;
  } catch (error) {
    showReviewError(error.message);
    if (error.status === 401) requireDeviceKey(error.message);
  }
}

const ZOOM_LEVELS = [1, 2, 4];
let viewerZoom = 0;

function setViewerZoom(index, focusX = 0.5, focusY = 0.5) {
  viewerZoom = index;
  const zoom = ZOOM_LEVELS[index];
  photoViewerImage.style.width = `${zoom * 100}%`;
  photoViewerImage.style.cursor = index === ZOOM_LEVELS.length - 1 ? "zoom-out" : "zoom-in";
  photoViewerZoom.textContent = `${zoom}×`;
  // Mantém no centro o ponto tocado.
  const frame = photoViewerFrame;
  frame.scrollLeft = focusX * photoViewerImage.clientWidth - frame.clientWidth / 2;
  frame.scrollTop = focusY * photoViewerImage.clientHeight - frame.clientHeight / 2;
}

function openPhotoViewer() {
  if (!reviewPhoto.src) return;
  photoViewerImage.src = reviewPhoto.src;
  photoViewer.showModal();
  setViewerZoom(0);
}

photoViewerImage.addEventListener("click", (event) => {
  const box = photoViewerImage.getBoundingClientRect();
  const focusX = (event.clientX - box.left) / box.width;
  const focusY = (event.clientY - box.top) / box.height;
  setViewerZoom((viewerZoom + 1) % ZOOM_LEVELS.length, focusX, focusY);
});
photoViewerClose.addEventListener("click", () => photoViewer.close());
photoViewer.addEventListener("close", () => photoViewerImage.removeAttribute("src"));
reviewPhotoButton.addEventListener("click", openPhotoViewer);

function cleanupReview() {
  if (photoViewer.open) photoViewer.close();
  if (review?.url) URL.revokeObjectURL(review.url);
  reviewPhoto.removeAttribute("src");
  review = null;
}

function closeReview() {
  if (reviewDialog.open) reviewDialog.close();
  // Limpa já: o evento "close" chega depois, quando a próxima conferência pode estar aberta.
  cleanupReview();
}

reviewDialog.addEventListener("close", () => {
  // Fechada pelo Esc ou pelo botão voltar; se outra conferência já abriu, não mexe nela.
  if (!reviewDialog.open) cleanupReview();
});

async function handleReviewUnitChange() {
  if (!review) return;
  review.unitId = reviewUnit.value || null;
  if (review.mode !== "confirmar") return;
  try {
    await loadResidents(review.unitId);
  } catch (error) {
    showReviewError(error.message);
  }
}

async function finishConfirmation(id, message) {
  await removerResolvida(id);
  closeReview();
  await refreshQueue();
  setStatus(message);
  await openNextReview();
}

async function handleReviewSubmit(event) {
  event.preventDefault();
  if (!review) return;
  const { id, mode, photo } = review;
  const unitId = reviewUnit.value;
  const recipientId = reviewRecipient.value;
  if (!unitId || (mode === "confirmar" && !recipientId)) {
    showReviewError(mode === "confirmar" ? "Escolha a unidade e o destinatário." : "Escolha a unidade.");
    return;
  }
  reviewSubmit.disabled = true;
  showReviewError("");
  try {
    if (mode === "unidade") {
      await reenviarComUnidade(id, unitId);
      closeReview();
      await refreshQueue();
      setStatus("Foto pronta para reenvio com a unidade informada.");
      await openNextReview();
      if (navigator.onLine && employee) await syncQueue({ manual: true });
      return;
    }
    const processingId = photo.result.processing_id;
    try {
      await confirmProcessing(processingId, { unitId, recipientId });
      await finishConfirmation(id, "Encomenda registrada após a conferência.");
    } catch (error) {
      if (error.status === 409) {
        // Já registrada (por exemplo, em outro aparelho), com falha ou expirada.
        const current = await getProcessing(processingId).catch(() => null);
        if (current?.status === "registered") {
          await finishConfirmation(id, "Esta encomenda já estava registrada.");
          return;
        }
        await atualizarStatus(id, "erro", {
          lastError: "A leitura não pode mais ser confirmada (expirou ou falhou). Tire uma nova foto.",
        });
        closeReview();
        await refreshQueue();
        setStatus("A leitura não pode mais ser confirmada. Tire uma nova foto.");
        return;
      }
      if (error.status === 401) requireDeviceKey(error.message);
      showReviewError(error.message);
    }
  } catch (error) {
    showReviewError(error.message);
  } finally {
    if (review) reviewSubmit.disabled = false;
  }
}

function showUpdateAvailable(registration) {
  if (!registration.waiting) return;
  serviceWorkerRegistration = registration;
  updateButton.hidden = false;
  setStatus("Nova versão disponível. Atualize quando terminar as capturas.");
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    setStatus("Este navegador não oferece suporte ao modo PWA offline.");
    return;
  }

  try {
    const registration = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
    serviceWorkerRegistration = registration;
    if (registration.waiting) showUpdateAvailable(registration);
    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      installing?.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigator.serviceWorker.controller) {
          showUpdateAvailable(registration);
        }
      });
    });
  } catch (error) {
    setStatus(`Não foi possível ativar o modo offline: ${error.message}`);
  }
}

loginForm.addEventListener("submit", (event) => void handleLogin(event));
deviceKeyForm.addEventListener("submit", handleSaveDeviceKey);
deviceKeyRemove.addEventListener("click", handleRemoveDeviceKey);
reviewForm.addEventListener("submit", (event) => void handleReviewSubmit(event));
reviewUnit.addEventListener("change", () => void handleReviewUnitChange());
reviewCancel.addEventListener("click", closeReview);
logoutButton.addEventListener("click", handleLogout);
condominiumSelect.addEventListener("change", () => {
  locationValidationId += 1;
  validateLocationButton.disabled = false;
  try {
    showCondominium(selectedCondominium());
    validatedLocation = null;
    captureStep.hidden = true;
    locationResult.className = "location-result";
    locationResult.textContent = "Condomínio alterado. Valide o local novamente.";
    if (cameraActive) handleStopCamera();
  } catch (error) {
    setStatus(error.message);
  }
});
locationMode.addEventListener("change", () => {
  locationValidationId += 1;
  validateLocationButton.disabled = false;
  validatedLocation = null;
  captureStep.hidden = true;
  locationResult.className = "location-result";
  locationResult.textContent = "Modo alterado. Valide o local novamente.";
  if (cameraActive) handleStopCamera();
});
validateLocationButton.addEventListener("click", () => void handleLocationValidation());
startCameraButton.addEventListener("click", () => void handleStartCamera());
stopCameraButton.addEventListener("click", () => {
  handleStopCamera();
  void reviewAfterCapture();
});
captureReviewButton.addEventListener("click", () => {
  const target = captureReviewTarget;
  if (!target) return;
  handleStopCamera();
  void openReview(target.id, target.mode);
});
captureButton.addEventListener("click", () => void handleCapture());
video.addEventListener("click", (event) => {
  if (!cameraReady) return;
  const box = video.getBoundingClientRect();
  void camera.focusAt((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
});
sendButton.addEventListener("click", () => {
  void syncQueue({ manual: true }).catch((error) => setStatus(`Falha no envio: ${error.message}`));
});
clearButton.addEventListener("click", () => void handleClearQueue());
updateButton.addEventListener("click", () => {
  if (!serviceWorkerRegistration?.waiting) return;
  serviceWorkerRegistration.waiting.postMessage({ type: "SKIP_WAITING" });
});
navigator.serviceWorker?.addEventListener("controllerchange", () => {
  if (!hadServiceWorkerController || reloadingForUpdate) {
    hadServiceWorkerController = true;
    return;
  }
  reloadingForUpdate = true;
  window.location.reload();
});

window.addEventListener("online", () => {
  updateConnectionStatus();
  setStatus("Conexão restabelecida. Retomando envios.");
  if (employee) {
    void syncQueue().catch((error) => setStatus(`Falha ao retomar a fila: ${error.message}`));
  }
});
window.addEventListener("offline", () => {
  updateConnectionStatus();
  setStatus("Offline. As capturas continuarão salvas neste dispositivo.");
});
window.addEventListener("beforeunload", () => camera.destroy(), { once: true });

configurarSincronizacao({
  canSync: () => Boolean(employee),
  onChange: refreshQueue,
  onProgress: (current, total) => setStatus(`Enviando ${current} de ${total}…`),
  onStatus: setStatus,
  onAuthRequired: () => requireDeviceKey(
    usesRealApi()
      ? "Chave do aparelho ausente, inválida ou vencida. Informe uma chave válida em Chave do aparelho."
      : "Autenticação necessária ou indisponível. Atualize o token no provedor de autenticação e tente novamente.",
  ),
});

async function initialize() {
  checkSecureContext();
  updateConnectionStatus();
  showDeviceKeyState();
  await registerServiceWorker();
  const recovered = await recuperarEnviosInterrompidos();
  await refreshQueue();
  if (!window.isSecureContext) {
    setStatus("Use HTTPS para liberar câmera e localização do aparelho. Os modos demo continuam disponíveis.");
  } else if (recovered > 0) {
    setStatus(`${recovered} envio(s) interrompido(s) foram recuperados. Entre para continuar.`);
  } else if (!API_URL.trim()) {
    setStatus("Modo de demonstração local. Entre para validar o fluxo e habilitar os envios mock.");
  } else {
    setStatus("Entre com uma conta de demonstração para iniciar.");
  }
}

void initialize().catch((error) => {
  setStatus(`Falha ao iniciar o ScanEntrega: ${error.message}`);
});
