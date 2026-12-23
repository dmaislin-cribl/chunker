// 1.3.146: commands the UI queues for something an engine owns (runs at cmd/<runId>/, benchmarks at
// bench/cmd/<id>/), with one rule for reading them: a command that could not be read stays queued for
// the next pass (its key is not returned, so it is never acknowledged unread); a key that reads as
// nothing is returned, so it is removed. Keys are removed with `ack` only once what they changed is saved;
// the engine's applied-ids record stops a command being applied twice when that removal fails.
import { noteQuiet, quiet } from '../app/bestEffort.js';
import type { KvStore } from './kv.js';

export interface QueuedCommand<C> {
  key: string;
  command: C;
}

export class CommandQueue<C extends { at: number }> {
  private readonly kv: KvStore;
  /** The prefix of one owner's commands, e.g. `cmd/<runId>/`. */
  private readonly prefix: (owner: string) => string;
  private readonly label: string;

  constructor(kv: KvStore, prefix: (owner: string) => string, label: string) {
    this.kv = kv;
    this.prefix = prefix;
    this.label = label;
  }

  async put(owner: string, name: string, command: C): Promise<void> {
    await this.kv.put(`${this.prefix(owner)}${name}`, command);
  }

  /** Commands waiting for `owner`, oldest first (by `at`, then key), and every key that may be removed. */
  async peek(owner: string): Promise<{ commands: QueuedCommand<C>[]; keys: string[] }> {
    const listed = (await this.kv.keys(this.prefix(owner))).sort();
    const commands: QueuedCommand<C>[] = [];
    const keys: string[] = [];
    for (const key of listed) {
      let command: C | undefined;
      try {
        command = await this.kv.get<C>(key);
      } catch (e) {
        noteQuiet(this.label, e);
        continue; // read failed: leave it for the next pass
      }
      keys.push(key); // gone or empty: safe to remove
      if (command) commands.push({ key, command });
    }
    commands.sort((a, b) => a.command.at - b.command.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return { commands, keys };
  }

  async ack(keys: string[]): Promise<void> {
    for (const k of keys) await this.kv.delete(k).catch(quiet(this.label));
  }

  /** Deletes every command queued for `owner`. */
  async clear(owner: string, strict = false): Promise<void> {
    const keys = strict ? await this.kv.keys(this.prefix(owner)) : await this.kv.keys(this.prefix(owner)).catch(quiet(this.label, [] as string[]));
    for (const k of keys) {
      if (strict) await this.kv.delete(k);
      else await this.kv.delete(k).catch(quiet(this.label));
    }
  }
}
