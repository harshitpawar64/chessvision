import { env, InferenceSession, Tensor } from "../vendor/ort.wasm.min.mjs";

const SQUARE_SIZE = 64;
const BOARD_SIZE = 512;
const PIECE_CLASSES = [
  "b",
  "k",
  "n",
  "p",
  "q",
  "r",
  ".",
  "B",
  "K",
  "N",
  "P",
  "Q",
  "R",
];

let sessionPromise;

function getSession() {
  if (!sessionPromise) {
    env.wasm.wasmPaths = chrome.runtime.getURL("vendor/");
    sessionPromise = InferenceSession.create(
      chrome.runtime.getURL("chess_piece_classifier.onnx"),
    ).catch((err) => {
      sessionPromise = undefined;
      throw err;
    });
  }
  return sessionPromise;
}

export async function decodeDataUrl(dataUrl) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return createImageBitmap(blob);
}

export function resolveCropRect(bitmap, crop) {
  const scaleX = crop.viewportWidth ? bitmap.width / crop.viewportWidth : 1;
  const scaleY = crop.viewportHeight ? bitmap.height / crop.viewportHeight : 1;
  const rawX = Math.round(crop.x * scaleX);
  const rawY = Math.round(crop.y * scaleY);
  const rawW = Math.round(crop.width * scaleX);
  const rawH = Math.round(crop.height * scaleY);

  const x1 = Math.max(0, Math.min(rawX, bitmap.width - 1));
  const y1 = Math.max(0, Math.min(rawY, bitmap.height - 1));
  const x2 = Math.max(x1 + 1, Math.min(rawX + rawW, bitmap.width));
  const y2 = Math.max(y1 + 1, Math.min(rawY + rawH, bitmap.height));

  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export async function predictBoardSquares(bitmap, crop) {
  const pendingSession = getSession();

  const canvas = new OffscreenCanvas(BOARD_SIZE, BOARD_SIZE);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    bitmap,
    crop.x,
    crop.y,
    crop.width,
    crop.height,
    0,
    0,
    BOARD_SIZE,
    BOARD_SIZE,
  );

  const { data } = ctx.getImageData(0, 0, BOARD_SIZE, BOARD_SIZE);
  const planeSize = SQUARE_SIZE * SQUARE_SIZE;
  const squareStride = 3 * planeSize;
  const batchData = new Float32Array(64 * squareStride);

  for (let y = 0, rgba = 0; y < BOARD_SIZE; y++) {
    const sqRowOffset = (y >> 6) * 8;
    const pyOffset = (y & 63) * SQUARE_SIZE;
    for (let x = 0; x < BOARD_SIZE; x++, rgba += 4) {
      const base =
        (sqRowOffset + (x >> 6)) * squareStride + pyOffset + (x & 63);
      batchData[base] = data[rgba] / 255;
      batchData[base + planeSize] = data[rgba + 1] / 255;
      batchData[base + 2 * planeSize] = data[rgba + 2] / 255;
    }
  }

  const inputTensor = new Tensor("float32", batchData, [
    64,
    3,
    SQUARE_SIZE,
    SQUARE_SIZE,
  ]);
  const session = await pendingSession;
  const results = await session.run({ [session.inputNames[0]]: inputTensor });
  const probs = results[session.outputNames[0]].data;
  const numClasses = PIECE_CLASSES.length;

  const predictions = [];
  for (let i = 0; i < 64; i++) {
    const offset = i * numClasses;
    let bestIdx = 0;
    let bestProb = probs[offset];

    for (let c = 1; c < numClasses; c++) {
      const p = probs[offset + c];
      if (p > bestProb) {
        bestProb = p;
        bestIdx = c;
      }
    }

    predictions.push(PIECE_CLASSES[bestIdx]);
  }

  return predictions;
}
