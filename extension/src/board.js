import { predictBoardSquares } from "./classifier.js";
import { inferCastling, inferTurn, makeBoardFen } from "./utils.js";

export async function predictBoard(bitmap, crop) {
  const predictions = await predictBoardSquares(bitmap, crop);
  const orientation = inferOrientation(predictions);

  const pieces = new Array(64);
  const xorVal = orientation === "white" ? 56 : 7;
  for (let s = 0; s < 64; s++) {
    pieces[s] = predictions[s ^ xorVal];
  }

  const turn = inferTurn(pieces, orientation);
  const castling = inferCastling(pieces);
  const fen = `${makeBoardFen(pieces)} ${turn[0]} ${castling} - 0 1`;
  const url = `https://lichess.org/analysis/${fen.replaceAll(" ", "_")}?color=${orientation}`;

  return { fen, url };
}

function inferOrientation(predictions) {
  let whiteSum = 0;
  let whiteCount = 0;
  let blackSum = 0;
  let blackCount = 0;

  for (let i = 0; i < 64; i++) {
    const ch = predictions[i];
    if (ch >= "A" && ch <= "Z") {
      whiteSum += i >> 3;
      whiteCount++;
    } else if (ch >= "a" && ch <= "z") {
      blackSum += i >> 3;
      blackCount++;
    }
  }

  if (!whiteCount || !blackCount) return "white";
  return whiteSum / whiteCount >= blackSum / blackCount ? "white" : "black";
}
