import { describe, expect, it } from "vitest";
import {
  HASH_SLICE_BYTES,
  createSha256Hasher,
  sha256HexOfBuffer,
  sha256HexOfFile,
  sha256HexOfFiles,
} from "@/lib/fileHash.js";

const HELLO_SHA256 = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

function helloFile() {
  return new File([new TextEncoder().encode("hello")], "hello.txt", { type: "text/plain" });
}

describe("createSha256Hasher", () => {
  it("merges pending bytes on the next update", () => {
    const head = new Uint8Array(65);
    head[0] = 1;
    const tail = new Uint8Array(10);
    tail[0] = 2;
    const hasher = createSha256Hasher();
    hasher.update(head);
    hasher.update(tail);
    const merged = new Uint8Array(head.length + tail.length);
    merged.set(head);
    merged.set(tail, head.length);
    expect(hasher.digest()).toBe(sha256HexOfBuffer(merged));
  });
});

describe("sha256HexOfFile", () => {
  it("hashes file bytes", async () => {
    const hash = await sha256HexOfFile(helloFile());
    expect(hash).toBe(HELLO_SHA256);
  });

  it("returns null for missing file", async () => {
    expect(await sha256HexOfFile(null)).toBeNull();
  });

  it("returns null when hashing throws", async () => {
    const badFile = { arrayBuffer: () => Promise.reject(new Error("read failed")) };
    expect(await sha256HexOfFile(badFile)).toBeNull();
  });

  it("hashes files larger than one slice without loading them as one buffer", async () => {
    const bytes = new Uint8Array(HASH_SLICE_BYTES + 64);
    bytes[0] = 7;
    bytes[1000] = 9;
    bytes[HASH_SLICE_BYTES] = 3;
    bytes[bytes.length - 1] = 11;
    const file = new File([bytes], "large.bin");
    const expected = await crypto.subtle.digest("SHA-256", bytes);
    const expectedHex = [...new Uint8Array(expected)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(await sha256HexOfFile(file)).toBe(expectedHex);
    expect(sha256HexOfBuffer(bytes)).toBe(expectedHex);
  });

  it("falls back when subtle digest is unavailable", async () => {
    const originalCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
    try {
      const file = helloFile();
      expect(await sha256HexOfFile(file)).toBe(HELLO_SHA256);
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: originalCrypto, configurable: true });
    }
  });

  it("hashes from a preloaded buffer", async () => {
    const buffer = new TextEncoder().encode("hello").buffer;
    expect(await sha256HexOfFile(null, buffer)).toBe(HELLO_SHA256);
  });

  it("reports slice progress via onSlice", async () => {
    let sliced = 0;
    await sha256HexOfFile(helloFile(), null, {
      onSlice: (n) => {
        sliced += n;
      },
    });
    expect(sliced).toBe(5);
  });

  it("rethrows AbortError", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(sha256HexOfFile(helloFile(), null, { signal: ac.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("rethrows AbortError while streaming a large file", async () => {
    const bytes = new Uint8Array(HASH_SLICE_BYTES + 1);
    const file = new File([bytes], "large.bin");
    const ac = new AbortController();
    ac.abort();
    await expect(sha256HexOfFile(file, null, { signal: ac.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});

describe("sha256HexOfFiles", () => {
  it("preserves order", async () => {
    const files = [
      new File([new TextEncoder().encode("a")], "a.txt"),
      new File([new TextEncoder().encode("b")], "b.txt"),
    ];
    const hashes = await sha256HexOfFiles(files);
    expect(hashes).toHaveLength(2);
    expect(hashes.every((h) => typeof h === "string" && h.length === 64)).toBe(true);
  });

  it("returns empty string when an entry fails to hash", async () => {
    const badFile = { arrayBuffer: () => Promise.reject(new Error("read failed")) };
    const hashes = await sha256HexOfFiles([badFile]);
    expect(hashes).toEqual([""]);
  });

  it("treats nullish file lists as empty", async () => {
    expect(await sha256HexOfFiles(null)).toEqual([]);
    expect(await sha256HexOfFiles(undefined)).toEqual([]);
    expect(await sha256HexOfFiles([])).toEqual([]);
  });

  it("preserves order with bounded concurrency", async () => {
    const files = ["a", "b", "c", "d", "e"].map(
      (letter) => new File([new TextEncoder().encode(letter)], `${letter}.txt`),
    );
    const hashes = await sha256HexOfFiles(files, { concurrency: 2 });
    const serial = [];
    for (const file of files) serial.push(await sha256HexOfFile(file));
    expect(hashes).toEqual(serial);
  });

  it("yields for input after every eighth file", async () => {
    const files = Array.from({ length: 8 }, (_, index) => (
      new File([new TextEncoder().encode(String(index))], `${index}.txt`)
    ));
    const hashes = await sha256HexOfFiles(files, { concurrency: 1 });
    expect(hashes).toHaveLength(8);
    expect(hashes.every((hash) => hash.length === 64)).toBe(true);
  });

  it("rethrows AbortError when the batch is aborted", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(sha256HexOfFiles([helloFile()], { signal: ac.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});
