// 1.3.146: the one way the app stores a document that can outgrow a KV value (runs, archived runs,
// benchmarks). The packing itself is shared/run/runDoc.ts; this is the reading and writing around it:
//  - read: the envelope, then its parts; when a save replaced the parts mid-read, read once more;
//  - write: the new generation's parts first, then the envelope, then the old generation's parts go;
//  - remove: the envelope and every part.
// Old parts are found one of two ways. `tracked` remembers the generation this instance last read or
// wrote (no extra call; the run engine saves often). `list` lists the document's part keys before
// writing (one extra call; for documents written from more than one place).
import { ApiError } from '../api/core.js';
import { quiet } from '../app/bestEffort.js';
import { isPacked, packDoc, unpackDoc } from '../run/runDoc.js';
import type { KvStore } from './kv.js';

export interface PackedDocKeys {
  /** The envelope's key, e.g. `runs/doc/<id>`. */
  doc: (id: string) => string;
  /** The prefix of the document's part keys, e.g. `runs/part/<id>/`; a part is `<prefix><gen>/<n>`. */
  parts: (id: string) => string;
}

export const newGeneration = (now = Date.now()) => `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export class PackedDocs<T> {
  private readonly known = new Map<string, { gen: string; parts: number }>();
  private readonly kv: KvStore;
  private readonly keys: PackedDocKeys;
  /** Names the document in errors ("Run", "Benchmark"). */
  private readonly what: string;
  private readonly oldParts: 'tracked' | 'list';

  constructor(kv: KvStore, keys: PackedDocKeys, what: string, oldParts: 'tracked' | 'list') {
    this.kv = kv;
    this.keys = keys;
    this.what = what;
    this.oldParts = oldParts;
  }

  partKey(id: string, gen: string, n: number): string {
    return `${this.keys.parts(id)}${gen}/${n}`;
  }

  async read(id: string, again = true): Promise<T | undefined> {
    const head = await this.kv.get<unknown>(this.keys.doc(id));
    if (!isPacked(head)) {
      this.known.delete(id);
      return head as T | undefined;
    }
    const rest: string[] = [];
    if (head.parts > 1 && head.gen) {
      for (let n = 1; n < head.parts; n++) {
        const part = await this.kv.get<string>(this.partKey(id, head.gen, n));
        // A save replaced this generation while we read it: read the new one.
        if (typeof part !== 'string') {
          if (again) return this.read(id, false);
          throw new ApiError(500, `${this.what} "${id}" is stored in parts and part ${n} is missing.`);
        }
        rest.push(part);
      }
      this.known.set(id, { gen: head.gen, parts: head.parts });
    } else this.known.delete(id);
    return unpackDoc<T>(head, rest);
  }

  async write(id: string, doc: T, now = Date.now()): Promise<void> {
    const gen = newGeneration(now);
    const { head, parts } = packDoc(doc, gen);
    const prefix = this.keys.parts(id);
    const listed = this.oldParts === 'list' && (parts.length || isPacked(head)) ? await this.kv.keys(prefix).catch(quiet('packedDocs', [] as string[])) : [];
    const prev = this.known.get(id);
    for (const [i, part] of parts.entries()) await this.kv.put(this.partKey(id, gen, i + 1), part);
    await this.kv.put(this.keys.doc(id), head);
    if (parts.length) this.known.set(id, { gen, parts: parts.length + 1 });
    else this.known.delete(id);
    const old = this.oldParts === 'list'
      ? listed.filter((k) => !k.startsWith(`${prefix}${gen}/`))
      : prev && prev.gen !== gen ? Array.from({ length: prev.parts - 1 }, (_, i) => this.partKey(id, prev.gen, i + 1)) : [];
    for (const k of old) await this.kv.delete(k).catch(quiet('packedDocs'));
  }

  /** Deletes the envelope and every part. */
  async remove(id: string): Promise<void> {
    await this.kv.delete(this.keys.doc(id));
    for (const k of await this.kv.keys(this.keys.parts(id)).catch(quiet('packedDocs', [] as string[]))) await this.kv.delete(k).catch(quiet('packedDocs'));
    this.known.delete(id);
  }
}
