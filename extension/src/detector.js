const MAX_DETECT_DIM = 800;
const MIN_BOARD_SIZE = 64;
const GRID_INDICES = [7, 8, 15, 16, 23, 24, 31, 32, 39, 40, 47, 48, 55, 56];
const MID_INDICES = [
  3, 4, 11, 12, 19, 20, 27, 28, 35, 36, 43, 44, 51, 52, 59, 60,
];
const VERTICAL_BANDS = [
  [0, 1],
  [0, 0.55],
  [0.45, 1],
  [0.2, 0.8],
];

function medianOf(values) {
  values.sort();
  const mid = values.length >> 1;
  return (values[mid - 1] + values[mid]) * 0.5;
}

function nms1D(candidates, iouThreshold, maxResults) {
  candidates.sort((a, b) => b.score - a.score);
  const selected = [];
  for (const cand of candidates) {
    const candEnd = cand.start + cand.step * 8;
    const overlaps = selected.some((kept) => {
      const keptEnd = kept.start + kept.step * 8;
      const inter = Math.max(
        0,
        Math.min(candEnd, keptEnd) - Math.max(cand.start, kept.start),
      );
      const union = candEnd - cand.start + (keptEnd - kept.start) - inter;
      return union > 0 && inter / union > iouThreshold;
    });
    if (!overlaps) {
      selected.push(cand);
      if (selected.length >= maxResults) break;
    }
  }
  return selected;
}

function scoreGrid1D(profile, length, step, start) {
  let min1 = Infinity;
  let min2 = Infinity;
  let sumG = 0;

  for (let k = 1; k <= 7; k++) {
    const idx = Math.round(start + k * step);
    let val = profile[idx];
    if (idx > 0 && profile[idx - 1] > val) val = profile[idx - 1];
    if (idx + 1 < length && profile[idx + 1] > val) val = profile[idx + 1];
    sumG += val;
    if (val < min1) {
      min2 = min1;
      min1 = val;
    } else if (val < min2) {
      min2 = val;
    }
  }

  let sumM = 0;
  for (let k = 0; k < 8; k++) {
    sumM += profile[Math.round(start + (k + 0.5) * step)];
  }

  const meanG = sumG / 7;
  const meanM = sumM / 8;
  if (meanG <= 3 || min2 <= meanM * 1.15) return 0;

  return min2 + 0.5 * meanG - 1.5 * meanM;
}

function findTop1DMatches(profile, length, minStep, maxStep, maxResults) {
  const candidates = [];

  for (let step = minStep; step <= maxStep; step++) {
    const maxStart = length - step * 8;
    if (maxStart < 0) break;

    let bestStart = -1;
    let bestScore = 0;
    const stride = step >= 48 ? 3 : step >= 24 ? 2 : 1;

    for (let start = 0; start <= maxStart; start += stride) {
      const score = scoreGrid1D(profile, length, step, start);
      if (score > bestScore) {
        bestScore = score;
        bestStart = start;
      }
    }

    if (bestStart >= 0 && stride > 1) {
      for (
        let start = Math.max(0, bestStart - stride);
        start <= Math.min(maxStart, bestStart + stride);
        start++
      ) {
        const score = scoreGrid1D(profile, length, step, start);
        if (score > bestScore) {
          bestScore = score;
          bestStart = start;
        }
      }
    }

    if (bestScore > 0) {
      candidates.push({ start: bestStart, step, score: bestScore });
    }
  }

  return nms1D(candidates, 0.6, maxResults);
}

function refineAxis(profile, length, origin, step) {
  const radius = Math.max(2, Math.round(step * 0.18));
  let sumP = 0;
  let sumKP = 0;

  for (let k = 1; k <= 7; k++) {
    const expected = Math.round(origin + k * step);
    const lo = Math.max(0, expected - radius);
    const hi = Math.min(length - 1, expected + radius);
    let bestIdx = expected;
    let bestVal = -1;
    for (let i = lo; i <= hi; i++) {
      if (profile[i] > bestVal) {
        bestVal = profile[i];
        bestIdx = i;
      }
    }
    sumP += bestIdx;
    sumKP += (k - 4) * bestIdx;
  }

  const slope = sumKP / 28;
  if (slope < 6) {
    return {
      start: Math.max(0, Math.round(origin)),
      end: Math.min(length, Math.round(origin + step * 8)),
    };
  }

  const intercept = sumP / 7 - 4 * slope;
  const start = Math.max(0, Math.min(length - 1, Math.round(intercept)));
  const end = Math.max(
    start + 1,
    Math.min(length, Math.round(intercept + 8 * slope)),
  );
  return { start, end };
}

function meanGradAt(patch, indices, vertical) {
  let total = 0;
  if (vertical) {
    for (const y of indices) {
      const prev = (y - 1) * 64;
      const next = (y + 1) * 64;
      for (let x = 0; x < 64; x++) {
        total += Math.abs(patch[next + x] - patch[prev + x]);
      }
    }
  } else {
    for (const x of indices) {
      for (let y = 0; y < 64; y++) {
        const row = y * 64;
        total += Math.abs(patch[row + x + 1] - patch[row + x - 1]);
      }
    }
  }
  return total / (indices.length * 64);
}

function is8x8Board(gray, width, height, box) {
  if (box.width < MIN_BOARD_SIZE || box.height < MIN_BOARD_SIZE) return null;

  const aspect = box.width / box.height;
  if (aspect < 0.85 || aspect > 1.18) return null;

  const patch = new Float32Array(64 * 64);
  const scaleX = box.width / 64;
  const scaleY = box.height / 64;

  for (let py = 0; py < 64; py++) {
    const sy0 = Math.max(0, Math.floor(box.y + py * scaleY));
    const sy1 = Math.min(
      height,
      Math.max(sy0 + 1, Math.ceil(box.y + (py + 1) * scaleY)),
    );
    for (let px = 0; px < 64; px++) {
      const sx0 = Math.max(0, Math.floor(box.x + px * scaleX));
      const sx1 = Math.min(
        width,
        Math.max(sx0 + 1, Math.ceil(box.x + (px + 1) * scaleX)),
      );
      let sum = 0;
      let count = 0;
      for (let y = sy0; y < sy1; y++) {
        const rowOffset = y * width;
        for (let x = sx0; x < sx1; x++) {
          sum += gray[rowOffset + x];
          count++;
        }
      }
      patch[py * 64 + px] = sum / count;
    }
  }

  const cellBuf = new Float32Array(64);
  const medians = new Float32Array(64);
  const evenMedians = new Float32Array(32);
  const oddMedians = new Float32Array(32);
  let evenIdx = 0;
  let oddIdx = 0;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      let idx = 0;
      for (let dy = 0; dy < 8; dy++) {
        const rowOffset = (r * 8 + dy) * 64 + c * 8;
        for (let dx = 0; dx < 8; dx++) {
          cellBuf[idx++] = patch[rowOffset + dx];
        }
      }
      const med = medianOf(cellBuf);
      medians[r * 8 + c] = med;
      if (((r + c) & 1) === 0) {
        evenMedians[evenIdx++] = med;
      } else {
        oddMedians[oddIdx++] = med;
      }
    }
  }

  const medEven = medianOf(evenMedians);
  const medOdd = medianOf(oddMedians);
  const contrast = Math.abs(medEven - medOdd);
  if (contrast <= 8) return null;

  const paritySign = medEven > medOdd ? 1 : -1;
  const minStepDiff = Math.max(4, contrast * 0.2);
  let agree = 0;

  for (let r = 0; r < 8; r++) {
    let rowAgree = 0;
    for (let c = 0; c < 7; c++) {
      const expected = ((r + c) & 1) === 0 ? paritySign : -paritySign;
      if (
        (medians[r * 8 + c] - medians[r * 8 + c + 1]) * expected >=
        minStepDiff
      ) {
        rowAgree++;
      }
    }
    if (rowAgree < 4) return null;
    agree += rowAgree;
  }

  for (let c = 0; c < 8; c++) {
    let colAgree = 0;
    for (let r = 0; r < 7; r++) {
      const expected = ((r + c) & 1) === 0 ? paritySign : -paritySign;
      if (
        (medians[r * 8 + c] - medians[(r + 1) * 8 + c]) * expected >=
        minStepDiff
      ) {
        colAgree++;
      }
    }
    if (colAgree < 4) return null;
    agree += colAgree;
  }

  const agreement = agree / 112;
  if (agreement < 0.78) return null;

  const ratioX =
    meanGradAt(patch, GRID_INDICES, false) /
    (meanGradAt(patch, MID_INDICES, false) + 1e-5);
  const ratioY =
    meanGradAt(patch, GRID_INDICES, true) /
    (meanGradAt(patch, MID_INDICES, true) + 1e-5);
  const minRatio = Math.min(ratioX, ratioY);

  if ((contrast > 18 && minRatio > 1.25) || (contrast > 8 && minRatio > 1.65)) {
    return contrast * agreement * agreement * Math.min(minRatio, 3);
  }

  return null;
}

function fillProfileX(gxColPref, width, y0, y1, out) {
  const invH = 1 / Math.max(1, y1 - y0);
  const off0 = y0 * width;
  const off1 = y1 * width;
  for (let x = 0; x < width; x++) {
    out[x] = (gxColPref[off1 + x] - gxColPref[off0 + x]) * invH;
  }
}

function detectBoardFromGray(gray, width, height) {
  const minDim = Math.min(width, height);
  if (minDim < MIN_BOARD_SIZE) return null;

  const gxColPref = new Float32Array((height + 1) * width);
  const gyRowPref = new Float32Array(height * (width + 1));

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const nextPrefRow = (y + 1) * width;
    const gyPrefRow = y * (width + 1);
    let rowAcc = 0;

    for (let x = 0; x < width; x++) {
      const gxVal =
        x > 0 && x + 1 < width
          ? Math.min(64, Math.abs(gray[row + x + 1] - gray[row + x - 1]))
          : 0;
      gxColPref[nextPrefRow + x] = gxColPref[row + x] + gxVal;

      const gyVal =
        y > 0 && y + 1 < height
          ? Math.min(
              64,
              Math.abs(gray[row + width + x] - gray[row - width + x]),
            )
          : 0;
      rowAcc += gyVal;
      gyRowPref[gyPrefRow + x + 1] = rowAcc;
    }
  }

  const minStep = Math.max(8, Math.floor(minDim * 0.018));
  const maxStep = Math.floor(minDim / 8);

  const profX = new Float32Array(width);
  const profY = new Float32Array(height);
  const xProposals = [];

  for (const [f0, f1] of VERTICAL_BANDS) {
    const y0 = Math.floor(f0 * height);
    const y1 = Math.max(y0 + 1, Math.floor(f1 * height));
    fillProfileX(gxColPref, width, y0, y1, profX);
    xProposals.push(...findTop1DMatches(profX, width, minStep, maxStep, 6));
  }

  const uniqueX = nms1D(xProposals, 0.75, 16);
  const seenBoxes = new Set();
  let bestBoard = null;
  let bestRank = -1;

  for (const xCand of uniqueX) {
    const bx0 = xCand.start;
    const bx1 = Math.min(width, bx0 + xCand.step * 8);
    const invW = 1 / Math.max(1, bx1 - bx0);

    for (let y = 0; y < height; y++) {
      const row = y * (width + 1);
      profY[y] = (gyRowPref[row + bx1] - gyRowPref[row + bx0]) * invW;
    }

    const stepTol = Math.max(1, Math.round(xCand.step * 0.06));
    const syMin = Math.max(minStep, xCand.step - stepTol);
    const syMax = Math.min(maxStep, xCand.step + stepTol);
    const yMatches = findTop1DMatches(profY, height, syMin, syMax, 5);

    for (const yCand of yMatches) {
      const by0 = yCand.start;
      const by1 = Math.min(height, by0 + yCand.step * 8);
      fillProfileX(gxColPref, width, by0, by1, profX);

      const rx = refineAxis(profX, width, bx0, xCand.step);
      const ry = refineAxis(profY, height, by0, yCand.step);
      const rw = rx.end - rx.start;
      const rh = ry.end - ry.start;
      const stepX = rw / 8;
      const stepY = rh / 8;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const cx = Math.round(rx.start + dx * stepX);
          const cy = Math.round(ry.start + dy * stepY);
          if (cx < 0 || cy < 0 || cx + rw > width || cy + rh > height) continue;
          const key = `${cx},${cy},${rw},${rh}`;
          if (seenBoxes.has(key)) continue;
          seenBoxes.add(key);

          const candidate = { x: cx, y: cy, width: rw, height: rh };
          const score = is8x8Board(gray, width, height, candidate);
          if (score !== null) {
            const rank = score * Math.sqrt(rw * rh);
            if (rank > bestRank) {
              bestRank = rank;
              bestBoard = candidate;
            }
          }
        }
      }
    }
  }

  return bestBoard;
}

export function detectBoard(bitmap, region = null) {
  const srcX = region ? region.x : 0;
  const srcY = region ? region.y : 0;
  const srcW = region ? region.width : bitmap.width;
  const srcH = region ? region.height : bitmap.height;

  if (Math.min(srcW, srcH) < MIN_BOARD_SIZE) return null;

  const maxSide = Math.max(srcW, srcH);
  const scale = maxSide > MAX_DETECT_DIM ? MAX_DETECT_DIM / maxSide : 1;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "medium";
  ctx.drawImage(bitmap, srcX, srcY, srcW, srcH, 0, 0, width, height);

  const { data } = ctx.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);
  for (let i = 0, rgba = 0; i < gray.length; i++, rgba += 4) {
    gray[i] =
      (77 * data[rgba] + 150 * data[rgba + 1] + 29 * data[rgba + 2]) >> 8;
  }

  const board = detectBoardFromGray(gray, width, height);
  if (!board) return null;

  const invX = srcW / width;
  const invY = srcH / height;
  const x1 = Math.max(
    srcX,
    Math.min(srcX + srcW - 1, srcX + Math.round(board.x * invX)),
  );
  const y1 = Math.max(
    srcY,
    Math.min(srcY + srcH - 1, srcY + Math.round(board.y * invY)),
  );
  const x2 = Math.max(
    x1 + 1,
    Math.min(srcX + srcW, srcX + Math.round((board.x + board.width) * invX)),
  );
  const y2 = Math.max(
    y1 + 1,
    Math.min(srcY + srcH, srcY + Math.round((board.y + board.height) * invY)),
  );

  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}
