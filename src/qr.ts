/**
 * 森空岛二维码的终端渲染工具（仅使用 Node.js 标准库）.
 *
 * API 的 /login/endfield/qr 只返回 base64 PNG（1-bit 调色板位图），
 * 不提供二维码文本内容，因此这里手工解码 PNG，
 * 再按模块中心采样还原出 N×N 的二维码网格，最后用 Unicode 半块字符
 * （▀▄█）在终端中渲染，可直接用手机 App 扫码。
 */
import { inflateSync } from "node:zlib";

// 二维码网格的候选版本（模块数），标准 QR 版本为奇数
const CANDIDATE_N: number[] = [];
for (let n = 21; n < 60; n += 2) {
  CANDIDATE_N.push(n);
}
// 渲染时四周补充的白色静区（模块数）
const QUIET_ZONE = 2;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  if (pb <= pc) {
    return b;
  }
  return c;
}

function hasPngSignature(data: Buffer): boolean {
  if (data.length < PNG_SIGNATURE.length) {
    return false;
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (data[i] !== PNG_SIGNATURE[i]) {
      return false;
    }
  }
  return true;
}

/** 解码 1-bit 调色板 PNG，返回 bool 网格（true 表示黑色模块）. */
export function decodeQrPng(data: Buffer): boolean[][] {
  if (!hasPngSignature(data)) {
    throw new Error("不是有效的 PNG 文件");
  }
  let pos = 8;
  let width: number | null = null;
  let height = 0;
  let depth: number | null = null;
  let colorType: number | null = null;
  const idatChunks: Buffer[] = [];

  while (pos < data.length) {
    if (pos + 8 > data.length) {
      break;
    }
    const length = data.readUInt32BE(pos);
    const type = data.subarray(pos + 4, pos + 8).toString("latin1");
    const chunk = data.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR" && chunk.length >= 10) {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      depth = chunk[8] ?? null;
      colorType = chunk[9] ?? null;
    } else if (type === "IDAT") {
      idatChunks.push(chunk);
    }
    pos += 12 + length;
  }

  if (width === null || depth !== 1 || colorType !== 3) {
    throw new Error("不支持的 PNG 格式（需要 1-bit 调色板图片）");
  }

  const bytesPerRow = Math.floor((width + 7) / 8);
  const raw = inflateSync(Buffer.concat(idatChunks));
  if (raw.length !== (bytesPerRow + 1) * height) {
    throw new Error("PNG 数据长度不匹配");
  }

  let prev = Buffer.alloc(bytesPerRow);
  const grid: boolean[][] = [];
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p] ?? 0;
    p += 1;
    const row = Buffer.from(raw.subarray(p, p + bytesPerRow));
    p += bytesPerRow;
    for (let x = 0; x < bytesPerRow; x++) {
      const a = x > 0 ? (row[x - 1] ?? 0) : 0;
      const b = prev[x] ?? 0;
      const c = x > 0 ? (prev[x - 1] ?? 0) : 0;
      let current = row[x] ?? 0;
      if (filter === 1) {
        current = (current + a) & 0xff;
      } else if (filter === 2) {
        current = (current + b) & 0xff;
      } else if (filter === 3) {
        current = (current + Math.floor((a + b) / 2)) & 0xff;
      } else if (filter === 4) {
        current = (current + paeth(a, b, c)) & 0xff;
      }
      row[x] = current;
    }
    prev = row;
    const line: boolean[] = [];
    for (let x = 0; x < width; x++) {
      const byte = row[Math.floor(x / 8)] ?? 0;
      line.push(Boolean((byte >> (7 - (x % 8))) & 1));
    }
    grid.push(line);
  }
  return grid;
}

function contentBbox(grid: boolean[][]): [number, number, number, number] {
  const h = grid.length;
  const w = grid[0]?.length ?? 0;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = grid[y] ?? [];
    for (let x = 0; x < w; x++) {
      if (row[x]) {
        if (x < minX) {
          minX = x;
        }
        if (x > maxX) {
          maxX = x;
        }
        if (y < minY) {
          minY = y;
        }
        if (y > maxY) {
          maxY = y;
        }
      }
    }
  }
  if (maxX < 0) {
    throw new Error("二维码图片内容为空");
  }
  return [minX, minY, maxX, maxY];
}

function sampleGrid(
  grid: boolean[][],
  n: number,
  bbox: [number, number, number, number],
): boolean[][] {
  const [minX, minY, maxX, maxY] = bbox;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const out: boolean[][] = [];
  for (let j = 0; j < n; j++) {
    const row: boolean[] = [];
    const sy = Math.round(minY + ((j + 0.5) * bh) / n);
    for (let i = 0; i < n; i++) {
      const sx = Math.round(minX + ((i + 0.5) * bw) / n);
      row.push(grid[sy]?.[sx] ?? false);
    }
    out.push(row);
  }
  return out;
}

/** 按 QR 结构元素（定位图形、时序图形、固定暗模块）给网格打分. */
function scoreGrid(g: boolean[][]): number {
  const n = g.length;
  let score = 0;
  const cell = (x: number, y: number): boolean => g[y]?.[x] ?? false;

  const finderOk = (x0: number, y0: number): boolean => {
    for (let dy = 0; dy < 7; dy++) {
      for (let dx = 0; dx < 7; dx++) {
        const border = dx === 0 || dx === 6 || dy === 0 || dy === 6;
        const center = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        if (cell(x0 + dx, y0 + dy) !== (border || center)) {
          return false;
        }
      }
    }
    return true;
  };

  for (const [x0, y0] of [
    [0, 0],
    [n - 7, 0],
    [0, n - 7],
  ]) {
    if (x0 !== undefined && y0 !== undefined && finderOk(x0, y0)) {
      score += 49;
    }
  }
  // 时序图形：第 6 行 / 第 6 列，从 (8,6)/(6,8) 起黑白交替
  for (let i = 8; i < n - 8; i++) {
    if (cell(i, 6) === ((i - 8) % 2 === 0)) {
      score += 1;
    }
    if (cell(6, i) === ((i - 8) % 2 === 0)) {
      score += 1;
    }
  }
  // 固定暗模块（右下角附近）
  if (cell(n - 8, n - 1)) {
    score += 1;
  }
  return score;
}

/** 把 API 返回的像素位图还原为 N×N 模块网格（自动探测版本）. */
export function toGrid(grid: boolean[][]): boolean[][] {
  const bbox = contentBbox(grid);
  let bestN = 0;
  let bestScore = -1;
  for (const n of CANDIDATE_N) {
    const sample = sampleGrid(grid, n, bbox);
    const score = scoreGrid(sample);
    if (score > bestScore) {
      bestN = n;
      bestScore = score;
    }
  }
  if (bestN === 0) {
    throw new Error("无法识别二维码结构");
  }
  return sampleGrid(grid, bestN, bbox);
}

/** 把模块网格渲染成终端文本. */
export function renderQr(
  grid: boolean[][],
  asciiFallback = false,
): string[] {
  const n = grid.length;
  const size = n + QUIET_ZONE * 2;
  const canvas: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const row = canvas[j + QUIET_ZONE];
      if (row) {
        row[i + QUIET_ZONE] = grid[j]?.[i] ?? false;
      }
    }
  }

  if (asciiFallback) {
    return canvas.map((row) =>
      row.map((cell) => (cell ? "##" : "  ")).join(""),
    );
  }

  const lines: string[] = [];
  for (let y = 0; y < size; y += 2) {
    const top = canvas[y] ?? [];
    const bottom =
      y + 1 < size
        ? (canvas[y + 1] ?? [])
        : Array.from({ length: size }, () => false);
    let line = "";
    for (let x = 0; x < size; x++) {
      const t = top[x] ?? false;
      const b = bottom[x] ?? false;
      if (t && b) {
        line += "\u2588";
      } else if (t) {
        line += "\u2580";
      } else if (b) {
        line += "\u2584";
      } else {
        line += " ";
      }
    }
    lines.push(line);
  }
  return lines;
}
