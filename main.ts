import { readdirSync, readFileSync, writeFileSync } from "node:fs";

// Keep each distinct line once, at its last occurrence: scan backwards,
// keep a line the first time the backward scan meets it, then reverse.
// latin1 maps bytes 1:1 to code points, so lines stay byte-exact.

// Robust path: V8's Set hashes every byte natively. Used directly when
// the sampled-hash tables below see long probe chains (lines that differ
// only where the sample does not look, e.g. an id in the middle of an
// otherwise identical log line).
function dedupSet(buf: Buffer): Buffer | string {
  const lines = buf.toString("latin1").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const seen = new Set<string>();
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const size = seen.size;
    seen.add(line);
    if (seen.size !== size) kept.push(line);
  }
  if (kept.length === lines.length) return buf;
  kept.reverse();
  return kept.join("\n") + "\n";
}

// Fast path for short/medium lines: open-addressing table over the split
// lines, FNV-1a over every byte up to 24, over 24 spread bytes beyond.
// Equality is always verified, so the sample only affects speed.
// Returns null on a probe chain over 16: the caller falls back to Set.
function dedupStr(buf: Buffer): Buffer | string | null {
  const lines = buf.toString("latin1").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const n = lines.length;
  let cap = 16;
  while (cap < n * 2) cap *= 2;
  const table = new Int32Array(cap);
  const mask = cap - 1;
  const kept: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const line = lines[i];
    const len = line.length;
    let h = 0x811c9dc5 ^ len;
    if (len <= 24) {
      for (let k = 0; k < len; k++)
        h = Math.imul(h ^ line.charCodeAt(k), 0x01000193);
    } else {
      const step = len / 24;
      for (let k = 0; k < 24; k++)
        h = Math.imul(h ^ line.charCodeAt((k * step) | 0), 0x01000193);
    }
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
    let slot = h & mask;
    let probes = 0;
    for (;;) {
      const v = table[slot];
      if (v === 0) {
        table[slot] = i + 1;
        kept.push(line);
        break;
      }
      if (lines[v - 1] === line) break;
      if (++probes > 16) return null;
      slot = (slot + 1) & mask;
    }
  }
  if (kept.length === n) return buf;
  kept.reverse();
  return kept.join("\n") + "\n";
}

// Fast path for long lines: no decode or split at all. Line starts come
// from native indexOf, the hash mixes 8 spread 4-byte windows, hits are
// verified with native Buffer.compare, and kept ranges are copied once
// into a pre-sized output. Null on a long probe chain, as above.
function dedupBuf(buf: Buffer): Buffer | null {
  let capStarts = 1024;
  let starts = new Int32Array(capStarts);
  let n = 0;
  let p = 0;
  for (;;) {
    const q = buf.indexOf(10, p);
    if (q < 0) break;
    if (n === capStarts) {
      const grown = new Int32Array(capStarts * 2);
      grown.set(starts);
      starts = grown;
      capStarts *= 2;
    }
    starts[n++] = p;
    p = q + 1;
  }
  let cap = 16;
  while (cap < n * 2) cap *= 2;
  const table = new Int32Array(cap);
  const mask = cap - 1;
  const keptIdx = new Int32Array(n);
  let keptCount = 0;
  let outLen = 0;
  for (let i = n - 1; i >= 0; i--) {
    const s = starts[i];
    const e = i + 1 < n ? starts[i + 1] - 1 : buf.length - 1;
    const len = e - s;
    let h = 0x811c9dc5 ^ len;
    if (len >= 32) {
      const step = (len - 4) / 7;
      for (let k = 0; k < 8; k++)
        h = Math.imul(h ^ buf.readUInt32LE(s + ((k * step) | 0)), 0x01000193);
    } else if (len >= 4) {
      h = Math.imul(h ^ buf.readUInt32LE(s), 0x01000193);
      h = Math.imul(h ^ buf.readUInt32LE(e - 4), 0x01000193);
      h = Math.imul(h ^ (buf[s + (len >> 1)] | (buf[s + (len >> 2)] << 8)), 0x01000193);
    } else if (len > 0) {
      h = Math.imul(h ^ (buf[s] | (buf[e - 1] << 8)), 0x01000193);
    }
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
    let slot = h & mask;
    let probes = 0;
    for (;;) {
      const v = table[slot];
      if (v === 0) {
        table[slot] = i + 1;
        keptIdx[keptCount++] = i;
        outLen += len + 1;
        break;
      }
      const j = v - 1;
      const s2 = starts[j];
      const e2 = j + 1 < n ? starts[j + 1] - 1 : buf.length - 1;
      if (e2 - s2 === len && buf.compare(buf, s, e, s2, e2) === 0) break;
      if (++probes > 16) return null;
      slot = (slot + 1) & mask;
    }
  }
  if (keptCount === n) return buf;
  const out = Buffer.allocUnsafe(outLen);
  let o = 0;
  for (let k = keptCount - 1; k >= 0; k--) {
    const i = keptIdx[k];
    const s = starts[i];
    const e = i + 1 < n ? starts[i + 1] : buf.length;
    buf.copy(out, o, s, e);
    o += e - s;
  }
  return out;
}

const name = readdirSync("/input")[0];
const buf = readFileSync("/input/" + name);
const outPath = "/output/" + name.replace(/\.in$/, ".out");

let result: Buffer | string;
if (buf.length === 0) {
  result = "\n";
} else if (buf.indexOf(10) === buf.length - 1) {
  result = buf; // a single line is already deduplicated
} else {
  // Estimate the average line length from the first 16 KiB and pick the
  // table that suits it; a wrong guess only costs the Set fallback.
  const sample = Math.min(buf.length, 16384);
  let count = 0;
  let p = 0;
  for (;;) {
    const q = buf.indexOf(10, p);
    if (q < 0 || q >= sample) break;
    count++;
    p = q + 1;
  }
  const avg = count > 0 ? sample / count : Infinity;
  // dedupBuf assumes the promised trailing newline; anything else is Set's.
  result =
    buf[buf.length - 1] !== 10
      ? dedupSet(buf)
      : ((avg >= 160 ? dedupBuf(buf) : dedupStr(buf)) ?? dedupSet(buf));
}
writeFileSync(outPath, result, "latin1");

