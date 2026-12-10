import { PHOTO_MAX_BYTES, PHOTO_MAX_SIDE } from "./config.js";

/**
 * Maps common media-device errors to actionable Portuguese messages.
 * @param {unknown} error
 * @returns {string}
 */
function cameraErrorMessage(error) {
  if (!(error instanceof DOMException)) return "Não foi possível abrir a câmera.";
  if (error.name === "NotAllowedError" || error.name === "SecurityError") {
    return "Permissão da câmera negada. Autorize o acesso nas configurações do navegador.";
  }
  if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
    return "Nenhuma câmera foi encontrada neste dispositivo.";
  }
  if (error.name === "NotReadableError" || error.name === "TrackStartError") {
    return "A câmera está em uso por outro aplicativo. Feche-o e tente novamente.";
  }
  if (error.name === "OverconstrainedError") {
    return "A câmera não oferece a resolução solicitada.";
  }
  return "Não foi possível iniciar a câmera. Verifique as permissões e tente novamente.";
}

// Câmera traseira escolhida neste aparelho, para não repetir a busca a cada abertura.
const CAMERA_KEY = "scanentrega.camera";

const VIDEO_SIZE = {
  // Em 1920×1080 a etiqueta fica pequena demais para o OCR ler a unidade; pede o máximo
  // que a câmera oferecer. A foto ainda é tirada por ImageCapture quando disponível.
  width: { ideal: 3840 },
  height: { ideal: 2160 },
};

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function trackCapabilities(stream) {
  const track = stream?.getVideoTracks()[0];
  try {
    return track?.getCapabilities?.() ?? {};
  } catch {
    return {};
  }
}

/** Foco automático contínuo: a lente ultra-angular de vários celulares tem foco fixo e não o oferece. */
function hasAutofocus(stream) {
  return trackCapabilities(stream).focusMode?.includes("continuous") ?? false;
}

function rememberCamera(stream) {
  const deviceId = stream?.getVideoTracks()[0]?.getSettings?.().deviceId;
  try {
    if (deviceId) localStorage.setItem(CAMERA_KEY, deviceId);
  } catch {
    // Sem armazenamento local: a busca se repete na próxima abertura.
  }
}

function forgetCamera() {
  try {
    localStorage.removeItem(CAMERA_KEY);
  } catch {
    // Nada a esquecer.
  }
}

function savedCamera() {
  try {
    return localStorage.getItem(CAMERA_KEY);
  } catch {
    return null;
  }
}

/**
 * Controls a live camera stream and captures JPEG blobs without saving to the gallery.
 */
export class CameraController {
  #video;
  #canvas;
  #stream = null;
  #startRequestId = 0;
  #capturing = false;
  #autofocus = false;
  #onMessage;

  /**
   * @param {HTMLVideoElement} video
   * @param {HTMLCanvasElement} canvas
   * @param {(message: string) => void} onMessage
   */
  constructor(video, canvas, onMessage) {
    this.#video = video;
    this.#canvas = canvas;
    this.#onMessage = onMessage;
    document.addEventListener("visibilitychange", this.#handleVisibility);
  }

  #handleVisibility = () => {
    if (document.hidden && this.#stream) {
      this.stop();
      this.#onMessage("Câmera encerrada ao sair do app. Toque em Iniciar captura para reabrir.");
    }
  };

  async start() {
    if (this.#stream) return true;
    if (document.hidden) return false;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.#onMessage("A câmera requer HTTPS ou um navegador compatível.");
      return false;
    }

    const requestId = ++this.#startRequestId;
    try {
      const stream = await this.#openBackCamera(requestId);
      if (requestId !== this.#startRequestId || document.hidden) {
        stream.getTracks().forEach((track) => track.stop());
        if (requestId === this.#startRequestId) {
          this.#onMessage("Câmera encerrada ao sair do app. Toque em Iniciar captura para reabrir.");
        }
        return false;
      }
      this.#stream = stream;
      this.#video.srcObject = stream;
      await this.#video.play();
      if (
        requestId !== this.#startRequestId
        || document.hidden
        || this.#stream !== stream
        || !stream.getTracks().some((track) => track.readyState === "live")
      ) {
        stream.getTracks().forEach((track) => track.stop());
        if (this.#stream === stream) this.#stream = null;
        if (this.#video.srcObject === stream) this.#video.srcObject = null;
        if (requestId === this.#startRequestId) {
          this.#onMessage("Câmera encerrada ao sair do app. Toque em Iniciar captura para reabrir.");
        }
        return false;
      }
      this.#autofocus = hasAutofocus(stream);
      if (this.#autofocus) {
        stream.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
      }
      this.#onMessage("Câmera pronta.");
      return true;
    } catch (error) {
      if (requestId === this.#startRequestId) {
        this.stop();
        this.#onMessage(cameraErrorMessage(error));
      }
      return false;
    }
  }

  /** Se a câmera aberta tem foco automático (null antes de abrir). */
  get autofocus() {
    return this.#stream ? this.#autofocus : null;
  }

  /**
   * Abre a câmera traseira que tem foco automático. O navegador pode escolher a ultra-angular,
   * de foco fixo, que deixa a etiqueta pequena e borrada de perto; nesse caso tenta as outras
   * traseiras, uma de cada vez (vários aparelhos não abrem duas câmeras ao mesmo tempo).
   */
  async #openBackCamera(requestId) {
    const open = (video) => navigator.mediaDevices.getUserMedia({ video: { ...VIDEO_SIZE, ...video }, audio: false });
    const saved = savedCamera();
    if (saved) {
      try {
        return await open({ deviceId: { exact: saved } });
      } catch {
        forgetCamera();
      }
    }

    let stream = await open({ facingMode: { ideal: "environment" } });
    if (hasAutofocus(stream) || !navigator.mediaDevices.enumerateDevices) {
      if (hasAutofocus(stream)) rememberCamera(stream);
      return stream;
    }

    const firstId = stream.getVideoTracks()[0]?.getSettings?.().deviceId;
    const others = (await navigator.mediaDevices.enumerateDevices()).filter((device) => (
      device.kind === "videoinput"
      && device.deviceId
      && device.deviceId !== firstId
      && !/front|frontal|user/i.test(device.label)
    ));
    if (others.length === 0) return stream;

    stopStream(stream);
    for (const device of others) {
      if (requestId !== this.#startRequestId || document.hidden) break;
      let candidate;
      try {
        candidate = await open({ deviceId: { exact: device.deviceId } });
      } catch {
        continue;
      }
      if (hasAutofocus(candidate)) {
        rememberCamera(candidate);
        return candidate;
      }
      stopStream(candidate);
    }
    // Nenhuma traseira com foco automático: volta à que o navegador escolheu e guarda a escolha,
    // para não repetir a busca a cada abertura.
    const fallback = await open(firstId ? { deviceId: { exact: firstId } } : { facingMode: { ideal: "environment" } });
    rememberCamera(fallback);
    return fallback;
  }

  /**
   * Foca no ponto tocado da pré-visualização (x e y de 0 a 1), quando a câmera permite.
   * @returns {Promise<boolean>}
   */
  async focusAt(x, y) {
    const track = this.#stream?.getVideoTracks()[0];
    const modes = trackCapabilities(this.#stream).focusMode ?? [];
    if (!track || modes.length === 0) return false;
    const focusMode = modes.includes("single-shot") ? "single-shot" : modes.includes("continuous") ? "continuous" : null;
    if (!focusMode) return false;
    try {
      await track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x, y }], focusMode }] });
    } catch {
      try {
        await track.applyConstraints({ advanced: [{ focusMode }] });
      } catch {
        return false;
      }
    }
    if (focusMode === "single-shot" && modes.includes("continuous")) {
      // Depois de focar no ponto, volta ao contínuo para a próxima etiqueta.
      setTimeout(() => {
        if (this.#stream?.getVideoTracks()[0] === track) {
          track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
        }
      }, 2500);
    }
    return true;
  }

  stop() {
    this.#startRequestId += 1;
    this.#stream?.getTracks().forEach((track) => track.stop());
    this.#stream = null;
    this.#video.srcObject = null;
  }

  /**
   * Takes a photo at the highest practical resolution and limits it to PHOTO_MAX_SIDE.
   * @returns {Promise<{ blob: Blob, width: number, height: number, source: string } | null>}
   */
  async capture() {
    if (this.#capturing) return null;
    if (!this.#stream || this.#video.videoWidth === 0 || this.#video.videoHeight === 0) {
      throw new Error("A câmera ainda não está pronta.");
    }

    this.#capturing = true;
    try {
      const photo = await this.#takePhoto();
      if (photo) {
        try {
          return { ...(await this.#limit(photo)), source: "foto" };
        } catch {
          // Formato que o navegador não decodifica: usa o quadro do vídeo.
        }
      }
      return { ...(await this.#limit(await this.#grabFrame())), source: "video" };
    } finally {
      this.#capturing = false;
    }
  }

  /** Full-sensor photo via ImageCapture (Chrome/Android); null when unavailable. */
  async #takePhoto() {
    const track = this.#stream?.getVideoTracks()[0];
    if (!track || typeof window.ImageCapture !== "function") return null;
    try {
      const imageCapture = new window.ImageCapture(track);
      const settings = {};
      const range = (await imageCapture.getPhotoCapabilities())?.imageWidth;
      if (range?.max) settings.imageWidth = Math.max(range.min ?? 0, Math.min(range.max, PHOTO_MAX_SIDE));
      const blob = await imageCapture.takePhoto(settings);
      return blob.size > 0 ? blob : null;
    } catch {
      return null;
    }
  }

  async #grabFrame() {
    this.#canvas.width = this.#video.videoWidth;
    this.#canvas.height = this.#video.videoHeight;
    const context = this.#canvas.getContext("2d");
    if (!context) throw new Error("Não foi possível preparar a captura.");
    context.drawImage(this.#video, 0, 0, this.#canvas.width, this.#canvas.height);
    return this.#toJpeg(0.9);
  }

  /** Reduces to PHOTO_MAX_SIDE and re-encodes when the photo is too big or not JPEG. */
  async #limit(blob) {
    if (!("createImageBitmap" in window)) return { blob, width: 0, height: 0 };
    const bitmap = await createImageBitmap(blob);
    try {
      const { width, height } = bitmap;
      const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(width, height));
      if (scale === 1 && blob.size <= PHOTO_MAX_BYTES && blob.type === "image/jpeg") {
        return { blob, width, height };
      }
      this.#canvas.width = Math.round(width * scale);
      this.#canvas.height = Math.round(height * scale);
      const context = this.#canvas.getContext("2d");
      if (!context) throw new Error("Não foi possível preparar a captura.");
      context.drawImage(bitmap, 0, 0, this.#canvas.width, this.#canvas.height);
      return { blob: await this.#toJpeg(0.9), width: this.#canvas.width, height: this.#canvas.height };
    } finally {
      bitmap.close();
    }
  }

  #toJpeg(quality) {
    return new Promise((resolve, reject) => {
      this.#canvas.toBlob(
        (result) => result ? resolve(result) : reject(new Error("Não foi possível gerar a foto.")),
        "image/jpeg",
        quality,
      );
    });
  }

  destroy() {
    document.removeEventListener("visibilitychange", this.#handleVisibility);
    this.stop();
  }
}
