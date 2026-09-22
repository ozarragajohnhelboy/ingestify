/**
 * Compute the SHA-256 hex digest of a File/Blob's raw bytes.
 *
 * Must match the backend, which hashes the uploaded payload with
 * `hashlib.sha256(payload).hexdigest()`. Used to detect already-uploaded
 * MetroCount files by content rather than by filename.
 *
 * @param {File|Blob} file
 * @returns {Promise<string|null>} lowercase hex digest, or null if hashing is unavailable.
 */
export async function sha256HexOfFile(file, buffer = null) {
  if (!file && !buffer) return null;
  try {
    const payload = buffer || (await file.arrayBuffer());
    if (typeof crypto === "undefined" || !crypto.subtle) {
      return sha256HexOfBuffer(payload);
    }
    const digest = await crypto.subtle.digest("SHA-256", payload);
    const bytes = new Uint8Array(digest);
    let hex = "";
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  } catch {
    return null;
  }
}

/**
 * Hash a list of files with bounded concurrency, preserving order. Entries that
 * fail to hash come back as empty strings so the backend can fall back to
 * filename matching for them.
 *
 * Unbounded Promise.all would read every large file into memory at once and
 * stall BT uploads of big folders.
 *
 * @param {Array<File|Blob>} files
 * @param {{ concurrency?: number }} [options]
 * @returns {Promise<string[]>}
 */
export const HASH_FILE_CONCURRENCY = 4;

export async function sha256HexOfFiles(files, options = {}) {
  const list = files || [];
  if (!list.length) return [];
  const concurrency = Math.max(1, Math.floor(Number(options.concurrency) || HASH_FILE_CONCURRENCY));
  const results = new Array(list.length);
  let next = 0;

  async function runner() {
    while (true) {
      const i = next++;
      if (i >= list.length) return;
      results[i] = (await sha256HexOfFile(list[i])) || "";
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, () => runner()));
  return results;
}

function rightRotate(value, amount) {
  return (value >>> amount) | (value << (32 - amount));
}

/**
 * Compute the SHA-256 hex digest of raw bytes.
 * @param {ArrayBuffer} buffer
 * @returns {string}
 */
export function sha256HexOfBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  const bitLength = bytes.length * 8;
  const paddedLength = (((bytes.length + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const constants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
    0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
    0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
    0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
    0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const words = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      words[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rightRotate(words[i - 15], 7) ^ rightRotate(words[i - 15], 18) ^ (words[i - 15] >>> 3);
      const s1 = rightRotate(words[i - 2], 17) ^ rightRotate(words[i - 2], 19) ^ (words[i - 2] >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + constants[i] + words[i]) >>> 0;
      const s0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  return hash.map((word) => word.toString(16).padStart(8, "0")).join("");
}

/** MD5 hex of raw bytes. Matches the MD5 GCS stores on each object. */
export function md5HexOfBuffer(buffer) {
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const bitLen = data.length * 8;
  const padLen = (56 - ((data.length + 1) % 64) + 64) % 64;
  const msg = new Uint8Array(data.length + 1 + padLen + 8);
  msg.set(data);
  msg[data.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(msg.length - 8, bitLen >>> 0, true);
  view.setUint32(msg.length - 4, Math.floor(bitLen / 0x100000000), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const shift = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
    20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10,
    15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const sine = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) sine[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const rotl = (value, bits) => ((value << bits) | (value >>> (32 - bits))) >>> 0;

  for (let offset = 0; offset < msg.length; offset += 64) {
    const words = new Uint32Array(16);
    for (let j = 0; j < 16; j += 1) words[j] = view.getUint32(offset + j * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let mixed = 0;
      let index = 0;
      if (i < 16) {
        mixed = (b & c) | (~b & d);
        index = i;
      } else if (i < 32) {
        mixed = (d & b) | (~d & c);
        index = (5 * i + 1) % 16;
      } else if (i < 48) {
        mixed = b ^ c ^ d;
        index = (3 * i + 5) % 16;
      } else {
        mixed = c ^ (b | ~d);
        index = (7 * i) % 16;
      }
      const next = (mixed + a + sine[i] + words[index]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotl(next, shift[i])) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  let hex = "";
  for (let i = 0; i < out.length; i += 1) hex += out[i].toString(16).padStart(2, "0");
  return hex;
}

export async function md5HexOfFile(file) {
  if (!file || typeof file.arrayBuffer !== "function") return null;
  try {
    return md5HexOfBuffer(await file.arrayBuffer());
  } catch {
    return null;
  }
}
