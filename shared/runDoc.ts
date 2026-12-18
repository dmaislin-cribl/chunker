// How a run document is stored (1.3.82). Cribl caps one app-store value at 100 KiB
// (MAX_KV_VALUE_SIZE in Cribl's KeyValueStore endpoint; a bigger PUT is refused with HTTP 413), and a
// run with hundreds of chunks is bigger than that as JSON (731 chunks ≈ 235 KB, live). So:
//  - a document that fits is stored as plain JSON, as before (every older run reads unchanged);
//  - a bigger one is gzipped and stored as base64 text in a small envelope (≈ 10× smaller);
//  - one still too big is split: the envelope holds the first part and the count, and the other
//    parts sit at `runs/part/<id>/<gen>/<n>`. Each save writes a new generation's parts first, then
//    the envelope, then deletes the previous generation's parts, so a reader never mixes two saves.
// Pure apart from fflate (pure JS, works in the browser and in backend functions).
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate/browser';

/** Bytes a stored value may take: Cribl's 100 KiB less room for the envelope and escaping. */
export const DOC_LIMIT_BYTES = 90_000;
/** Base64 characters per part. */
export const PART_CHARS = 90_000;
export const PACKED = 'chunker-gzip-b64';

export interface PackedDoc {
  packed: typeof PACKED;
  /** Total parts (1 = everything is in `data`). */
  parts: number;
  /** Generation of the other parts' keys. */
  gen?: string;
  data: string;
}

export const partKey = (id: string, gen: string, n: number) => `runs/part/${id}/${gen}/${n}`;
export const partPrefix = (id: string) => `runs/part/${id}/`;

export function isPacked(v: unknown): v is PackedDoc {
  return !!v && typeof v === 'object' && (v as PackedDoc).packed === PACKED && typeof (v as PackedDoc).data === 'string';
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** What to write: the value at `runs/doc/<id>`, and the other parts (index 1..) when it was split. */
export function packDoc(doc: unknown, gen: string): { head: unknown; parts: string[] } {
  const json = JSON.stringify(doc);
  if (strToU8(json).length <= DOC_LIMIT_BYTES) return { head: doc, parts: [] };
  const b64 = toBase64(gzipSync(strToU8(json), { level: 9 }));
  const slices: string[] = [];
  for (let i = 0; i < b64.length; i += PART_CHARS) slices.push(b64.slice(i, i + PART_CHARS));
  const head: PackedDoc = { packed: PACKED, parts: slices.length, data: slices[0] ?? '' };
  if (slices.length > 1) head.gen = gen;
  return { head, parts: slices.slice(1) };
}

/** The document from its envelope and the other parts in order (`rest` is empty for one part). */
export function unpackDoc<T>(head: PackedDoc, rest: string[]): T {
  return JSON.parse(strFromU8(gunzipSync(fromBase64(head.data + rest.join(''))))) as T;
}

/** UTF-8 size of a value as the app store receives it. */
export function storedBytes(value: unknown): number {
  return strToU8(JSON.stringify(value)).length;
}
