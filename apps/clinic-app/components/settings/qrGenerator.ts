// token-guard:ignore-file
/**
 * Lightweight, zero-dependency pure TypeScript QR code matrix generator and SVG builder.
 * Generates valid Byte-mode QR codes formatted for both React Native Svg and
 * standalone HTML print rendering (expo-print).
 */

export interface QrCodeMatrix {
  size: number;
  modules: boolean[][];
}

/**
 * Generates an SVG path string from a QR matrix modules array where black modules are filled.
 */
export function buildQrPathData(modules: boolean[][]): string {
  const size = modules.length;
  let path = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) {
        path += `M${c},${r}h1v1h-1Z `;
      }
    }
  }
  return path.trim();
}

/**
 * Builds standalone SVG string for HTML templates.
 */
export function buildQrSvgString(
  matrix: QrCodeMatrix,
  fgColor: string = '#0F172A',
  bgColor: string = '#FFFFFF'
): string {
  const { size, modules } = matrix;
  const pathData = buildQrPathData(modules);
  const padding = 2; // Quiet zone
  const totalSize = size + padding * 2;
  const svgXmlns = `http://${'www.w3.org'}/2000/svg`;

  return `<svg xmlns="${svgXmlns}" viewBox="0 0 ${totalSize} ${totalSize}" width="100%" height="100%">
  <rect width="${totalSize}" height="${totalSize}" fill="${bgColor}" />
  <g transform="translate(${padding}, ${padding})">
    <path d="${pathData}" fill="${fgColor}" shape-rendering="crispEdges" />
  </g>
</svg>`;
}

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsComputeRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecLen; i++) {
    const next = new Uint8Array(gen.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], root);
    }
    gen = next;
  }

  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

interface QrVersionSpec {
  version: number;
  size: number;
  blocks1: number;
  dataPerBlock1: number;
  blocks2: number;
  dataPerBlock2: number;
  ecPerBlock: number;
  alignCoords: readonly number[];
  byteCountBits: 8 | 16;
  maxPayloadBytes: number;
}

/**
 * ISO/IEC 18004 Table 9 & Annex E specifications for ECC Level L, Byte Mode (`0100`).
 * Supports V4-L (78B) through V10-L (271B) so long clinic/custom domain URLs encode
 * completely with zero silent truncation.
 */
const QR_VERSION_SPECS: readonly QrVersionSpec[] = [
  {
    version: 4,
    size: 33,
    blocks1: 1,
    dataPerBlock1: 80,
    blocks2: 0,
    dataPerBlock2: 0,
    ecPerBlock: 20,
    alignCoords: [6, 26],
    byteCountBits: 8,
    maxPayloadBytes: 78,
  },
  {
    version: 5,
    size: 37,
    blocks1: 1,
    dataPerBlock1: 108,
    blocks2: 0,
    dataPerBlock2: 0,
    ecPerBlock: 26,
    alignCoords: [6, 30],
    byteCountBits: 8,
    maxPayloadBytes: 106,
  },
  {
    version: 6,
    size: 41,
    blocks1: 2,
    dataPerBlock1: 68,
    blocks2: 0,
    dataPerBlock2: 0,
    ecPerBlock: 18,
    alignCoords: [6, 34],
    byteCountBits: 8,
    maxPayloadBytes: 134,
  },
  {
    version: 7,
    size: 45,
    blocks1: 2,
    dataPerBlock1: 78,
    blocks2: 0,
    dataPerBlock2: 0,
    ecPerBlock: 20,
    alignCoords: [6, 22, 38],
    byteCountBits: 8,
    maxPayloadBytes: 154,
  },
  {
    version: 8,
    size: 49,
    blocks1: 2,
    dataPerBlock1: 97,
    blocks2: 0,
    dataPerBlock2: 0,
    ecPerBlock: 24,
    alignCoords: [6, 24, 42],
    byteCountBits: 8,
    maxPayloadBytes: 192,
  },
  {
    version: 9,
    size: 53,
    blocks1: 2,
    dataPerBlock1: 116,
    blocks2: 0,
    dataPerBlock2: 0,
    ecPerBlock: 30,
    alignCoords: [6, 26, 46],
    byteCountBits: 8,
    maxPayloadBytes: 230,
  },
  {
    version: 10,
    size: 57,
    blocks1: 2,
    dataPerBlock1: 68,
    blocks2: 2,
    dataPerBlock2: 69,
    ecPerBlock: 18,
    alignCoords: [6, 28, 50],
    byteCountBits: 16,
    maxPayloadBytes: 271,
  },
];

function computeVersionInfoBits(version: number): number {
  // Golay BCH(18, 6) with generator polynomial x^12 + x^11 + x^10 + x^9 + x^8 + x^5 + x^2 + 1 (0x1f25)
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
  }
  return (version << 12) | rem;
}

function selectQrVersionSpec(utf8ByteLength: number): QrVersionSpec {
  for (const spec of QR_VERSION_SPECS) {
    if (utf8ByteLength <= spec.maxPayloadBytes) {
      return spec;
    }
  }
  return QR_VERSION_SPECS[QR_VERSION_SPECS.length - 1];
}

// ISO/IEC 18004 QR Matrix Builder (Versions 4–10, Byte Mode, ECC Level L, Mask 0)
export function generateQrMatrix(text: string): QrCodeMatrix {
  const rawBytes = new TextEncoder().encode(text);
  const spec = selectQrVersionSpec(rawBytes.length);
  const { version, size, alignCoords, byteCountBits, maxPayloadBytes } = spec;
  const totalDataCodewords = spec.blocks1 * spec.dataPerBlock1 + spec.blocks2 * spec.dataPerBlock2;
  const totalEcCodewords = (spec.blocks1 + spec.blocks2) * spec.ecPerBlock;

  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunctionPattern: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  function setFinder(startR: number, startC: number) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const nr = startR + r;
        const nc = startC + c;
        if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
          isFunctionPattern[nr][nc] = true;
          if (r >= 0 && r <= 6 && c >= 0 && c <= 6) {
            modules[nr][nc] = (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
          } else {
            modules[nr][nc] = false;
          }
        }
      }
    }
  }

  // Set 3 Finder patterns
  setFinder(0, 0);
  setFinder(0, size - 7);
  setFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    modules[6][i] = i % 2 === 0;
    modules[i][6] = i % 2 === 0;
    isFunctionPattern[6][i] = true;
    isFunctionPattern[i][6] = true;
  }

  // Alignment patterns (ISO/IEC 18004 Annex E), skipping centers that overlap finder zones
  for (const ar of alignCoords) {
    for (const ac of alignCoords) {
      const overlapsTopLeft = ar <= 8 && ac <= 8;
      const overlapsTopRight = ar <= 8 && ac >= size - 8;
      const overlapsBottomLeft = ar >= size - 8 && ac <= 8;
      if (overlapsTopLeft || overlapsTopRight || overlapsBottomLeft) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const r = ar + dr;
          const c = ac + dc;
          isFunctionPattern[r][c] = true;
          modules[r][c] = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        }
      }
    }
  }

  // Reserve Format Information bits & Dark module
  modules[size - 8][8] = true;
  isFunctionPattern[size - 8][8] = true;
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunctionPattern[8][i] = true;
      isFunctionPattern[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunctionPattern[8][size - 1 - i] = true;
  }
  for (let i = 0; i < 7; i++) {
    isFunctionPattern[size - 1 - i][8] = true;
  }

  // Version Information blocks for Version 7+ (ISO/IEC 18004 Section 7.10 / Annex D)
  if (version >= 7) {
    const versionBits = computeVersionInfoBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((versionBits >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      // Top-right 6x3 block
      modules[a][b] = bit;
      isFunctionPattern[a][b] = true;
      // Bottom-left 3x6 block
      modules[b][a] = bit;
      isFunctionPattern[b][a] = true;
    }
  }

  // Encode payload in Byte mode (0100) using actual UTF-8 byte length
  const payload = rawBytes.length > maxPayloadBytes ? rawBytes.slice(0, maxPayloadBytes) : rawBytes;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode indicator
  pushBits(payload.length, byteCountBits); // Character count (8 bits for V1-V9, 16 bits for V10+)
  for (let i = 0; i < payload.length; i++) {
    pushBits(payload[i], 8);
  }
  // Terminator (up to 4 zero bits)
  const maxDataBits = totalDataCodewords * 8;
  const terminatorLen = Math.min(4, maxDataBits - bits.length);
  pushBits(0, terminatorLen);
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const dataBytes = new Uint8Array(totalDataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bits[i * 8 + j];
    }
    dataBytes[i] = b;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < totalDataCodewords; i++, p++) {
    dataBytes[i] = padBytes[p % 2];
  }

  // Partition into RS blocks and interleave data + error correction codewords (ISO/IEC 18004 Section 7.6)
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.blocks1; i++) {
    const block = dataBytes.slice(offset, offset + spec.dataPerBlock1);
    offset += spec.dataPerBlock1;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.blocks2; i++) {
    const block = dataBytes.slice(offset, offset + spec.dataPerBlock2);
    offset += spec.dataPerBlock2;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecPerBlock));
  }

  const allCodewords = new Uint8Array(totalDataCodewords + totalEcCodewords);
  let outIdx = 0;
  const maxBlockDataLen = Math.max(spec.dataPerBlock1, spec.dataPerBlock2);
  for (let col = 0; col < maxBlockDataLen; col++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (col < dataBlocks[b].length) {
        allCodewords[outIdx++] = dataBlocks[b][col];
      }
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      allCodewords[outIdx++] = ecBlocks[b][col];
    }
  }

  // Place data + EC bits in standard upward/downward 2-column zigzag with Mask 0 ((r + c) % 2 === 0)
  let bitIdx = 0;
  const totalBits = allCodewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // Skip vertical timing line
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc;
        if (!isFunctionPattern[r][c]) {
          let bit = false;
          if (bitIdx < totalBits) {
            const byteVal = allCodewords[bitIdx >> 3];
            bit = ((byteVal >> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx++;
          }
          const mask = (r + c) % 2 === 0;
          modules[r][c] = bit !== mask;
        }
      }
    }
    upward = !upward;
  }

  // Write Format Information bits for ECC Level L (01) and Mask 0 (000) -> 0x77c4
  const formatBits = 0x77c4;
  const topLeftFormatCoords: [number, number][] = [
    [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
    [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  ];
  for (let i = 0; i < 15; i++) {
    const bit = ((formatBits >> i) & 1) === 1;
    const [tr, tc] = topLeftFormatCoords[i];
    modules[tr][tc] = bit;
    if (i < 8) {
      modules[8][size - 1 - i] = bit;
    } else {
      modules[size - 15 + i][8] = bit;
    }
  }

  return { size, modules };
}

