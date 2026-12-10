import { MAX_BRIGHTNESS, MIN_BRIGHTNESS, MIN_SHARPNESS } from "./config.js";

// Lado maior da foto, em pixels, na escala em que a nitidez é medida.
const SHARPNESS_SIDE = 1000;

/**
 * Calculates mean Rec. 601 luminance from RGBA pixel data.
 * @param {ArrayLike<number>} rgba
 * @returns {number}
 */
export function averageLuminance(rgba) {
  if (rgba.length === 0 || rgba.length % 4 !== 0) {
    throw new RangeError("Os pixels precisam conter dados RGBA completos.");
  }

  let total = 0;
  for (let index = 0; index < rgba.length; index += 4) {
    total += 0.299 * rgba[index] + 0.587 * rgba[index + 1] + 0.114 * rgba[index + 2];
  }
  return total / (rgba.length / 4);
}

/**
 * Evaluates brightness and returns a user-facing reason when rejected.
 * @param {number} brightness
 * @returns {{ accepted: boolean, brightness: number, reason: string | null }}
 */
export function evaluateBrightness(brightness) {
  if (!Number.isFinite(brightness) || brightness < 0 || brightness > 255) {
    throw new RangeError("A luminosidade precisa estar entre 0 e 255.");
  }
  if (brightness < MIN_BRIGHTNESS) {
    return { accepted: false, brightness, reason: "muito escura" };
  }
  if (brightness > MAX_BRIGHTNESS) {
    return { accepted: false, brightness, reason: "estourada" };
  }
  return { accepted: true, brightness, reason: null };
}

/**
 * Variância do laplaciano (vizinhança de 4) de uma imagem em tons de cinza: baixa quando a
 * foto está tremida ou fora de foco, porque as bordas do texto e dos códigos se espalham.
 * @param {ArrayLike<number>} gray luminância de 0 a 255, linha a linha
 * @param {number} width
 * @param {number} height
 * @returns {number}
 */
export function laplacianVariance(gray, width, height) {
  if (width < 3 || height < 3 || gray.length !== width * height) {
    throw new RangeError("A imagem precisa ter ao menos 3×3 pixels.");
  }
  let sum = 0;
  let sumSquares = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const value = gray[index - width] + gray[index + width] + gray[index - 1] + gray[index + 1] - 4 * gray[index];
      sum += value;
      sumSquares += value * value;
      count += 1;
    }
  }
  const mean = sum / count;
  return sumSquares / count - mean * mean;
}

/**
 * Evaluates sharpness and returns a user-facing reason when rejected.
 * @param {number} sharpness
 * @returns {{ accepted: boolean, sharpness: number, reason: string | null }}
 */
export function evaluateSharpness(sharpness) {
  if (!Number.isFinite(sharpness) || sharpness < 0) {
    throw new RangeError("A nitidez precisa ser um número não negativo.");
  }
  if (sharpness < MIN_SHARPNESS) {
    return { accepted: false, sharpness, reason: "tremida ou fora de foco" };
  }
  return { accepted: true, sharpness, reason: null };
}

function drawRegion(source, width, height, canvas, region) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Não foi possível preparar a análise da foto.");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  const [sx, sy, sw, sh] = region ?? [0, 0, width, height];
  context.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** Nitidez da metade central da foto, reduzida para SHARPNESS_SIDE no lado maior. */
function measureSharpness(source, width, height) {
  const scale = Math.min(1, SHARPNESS_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(3, Math.round((width * scale) / 2));
  canvas.height = Math.max(3, Math.round((height * scale) / 2));
  const rgba = drawRegion(source, width, height, canvas, [width / 4, height / 4, width / 2, height / 2]);
  const gray = new Float32Array(canvas.width * canvas.height);
  for (let index = 0; index < gray.length; index += 1) {
    const offset = index * 4;
    gray[index] = 0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2];
  }
  return laplacianVariance(gray, canvas.width, canvas.height);
}

/**
 * Checks average brightness and sharpness before the photo goes to the queue.
 * @param {Blob} blob
 * @returns {Promise<{ accepted: boolean, reason: string | null, brightness: number, sharpness: number | null }>}
 */
export async function assessImage(blob) {
  let bitmap;
  let imageUrl;
  try {
    let source;
    if ("createImageBitmap" in window) {
      bitmap = await createImageBitmap(blob);
      source = bitmap;
    } else {
      imageUrl = URL.createObjectURL(blob);
      source = new Image();
      source.src = imageUrl;
      await source.decode();
    }
    const width = source.width || source.naturalWidth;
    const height = source.height || source.naturalHeight;

    const small = document.createElement("canvas");
    small.width = 64;
    small.height = 64;
    const brightness = evaluateBrightness(averageLuminance(drawRegion(source, width, height, small)));
    if (!brightness.accepted) return { ...brightness, sharpness: null };

    const sharpness = evaluateSharpness(measureSharpness(source, width, height));
    return { accepted: sharpness.accepted, reason: sharpness.reason, brightness: brightness.brightness, sharpness: sharpness.sharpness };
  } finally {
    bitmap?.close();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  }
}
