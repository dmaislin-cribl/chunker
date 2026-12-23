// Cribl REST client, part of shared/api.ts (1.3.109: split by area; CriblApi in shared/api.ts
// extends these in turn, so every method is still on CriblApi). Every path used here must be declared
// in config/policies.yml (policiesOnly / Strict mode).
// 1.3.147: Stream is three classes in a chain: CriblGroups (api/streamGroups.ts: size, Workers, slots,
// load) < CriblCollect (api/streamCollect.ts: Collectors, rulesets, capture, map reads) < CriblStream
// (here: the Cribl HTTP Source, Destinations, Pipelines, Routes, commit and deploy).

import type { GitStatus, RoutesTable } from '../stream/streamRouting.js';
import { assertAppId, CRIBL_HTTP_ID } from '../ids.js';
import { ApiError, toError } from './core.js';
import { CHANGED_LOG_WINDOW, MAX_CHANGED_COMMITS, diffLines, sameCommit, gitDate, filePaths } from './util.js';
import { CriblCollect } from './streamCollect.js';
import { quiet } from '../app/bestEffort.js';

export type { GroupWorker } from './streamGroups.js';

export class CriblStream extends CriblCollect {
  // ---- Stream: Cribl HTTP Source, Destinations, Routes, commit and deploy (shared/stream/streamRouting.ts)


  /** A group's Source by id, or undefined when it doesn't exist. */
  async streamInput(group: string, id: string): Promise<Record<string, unknown> | undefined> {
    const res = await this.call(this.gp(group, `/system/inputs/${encodeURIComponent(id)}`));
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const item = (await res.json())?.items?.[0];
    if (!item) return undefined;
    const { status: _status, ...conf } = item as Record<string, unknown>;
    return conf;
  }

  /** Replaces a Source (Cribl removes omitted fields, so pass the whole object). */
  async saveStreamInput(group: string, input: Record<string, unknown>): Promise<void> {
    if (input.id !== CRIBL_HTTP_ID) throw new Error(`Refusing to change Source ${String(input.id)}: the app only turns on ${CRIBL_HTTP_ID}.`);
    const res = await this.call(this.gp(group, `/system/inputs/${encodeURIComponent(String(input.id))}`), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) return toError(res);
  }

  async streamOutputs(group: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.call(this.gp(group, '/system/outputs'));
    if (!res.ok) return toError(res);
    return ((await res.json())?.items ?? []).map(({ status: _s, ...o }: Record<string, unknown>) => o);
  }

  /** Creates a Destination, or replaces it when it already exists (idempotent setup). */
  async putStreamOutput(group: string, output: Record<string, unknown>): Promise<void> {
    const id = output.id;
    assertAppId(id, 'Destination');
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify(output) };
    const res = await this.call(this.gp(group, '/system/outputs'), { method: 'POST', ...init });
    if (res.ok) return;
    if (res.status !== 409 && res.status !== 400) return toError(res);
    const upd = await this.call(this.gp(group, `/system/outputs/${encodeURIComponent(id)}`), { method: 'PATCH', ...init });
    if (!upd.ok) return toError(upd);
  }

  /** Deletes one of the app's own Destinations (chunker_*, or chunker_* from before the rename). Missing counts as deleted. */
  async deleteStreamOutput(group: string, id: string): Promise<void> {
    assertAppId(id, 'Destination', 'delete');
    const res = await this.call(this.gp(group, `/system/outputs/${encodeURIComponent(id)}`), { method: 'DELETE' });
    if (res.status === 404) return;
    if (!res.ok) return toError(res);
  }

  /** Pipeline ids in a Worker Group, sorted, for the Route's Pipeline picker. */
  async streamPipelines(group: string): Promise<string[]> {
    const res = await this.call(this.gp(group, '/pipelines'));
    if (!res.ok) return toError(res);
    const items: { id?: unknown }[] = (await res.json())?.items ?? [];
    return items.map((p) => (typeof p.id === 'string' ? p.id : '')).filter(Boolean).sort();
  }

  async streamPipelineExists(group: string, id: string): Promise<boolean> {
    const res = await this.call(this.gp(group, `/pipelines/${encodeURIComponent(id)}`));
    if (res.status === 404) return false;
    if (!res.ok) return toError(res);
    return ((await res.json())?.items ?? []).length > 0;
  }

  async routesTable(group: string): Promise<RoutesTable> {
    const res = await this.call(this.gp(group, '/routes/default'));
    if (!res.ok) return toError(res);
    const t = (await res.json())?.items?.[0];
    if (!t || !Array.isArray(t.routes)) throw new ApiError(502, `Worker Group ${group} returned no Routing table.`);
    return t;
  }

  /** Replaces the whole Routing table (Cribl removes routes left out, so pass every route). */
  async saveRoutesTable(group: string, table: RoutesTable): Promise<void> {
    const res = await this.call(this.gp(group, '/routes/default'), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(table),
    });
    if (!res.ok) return toError(res);
  }

  /** Uncommitted changes in a group's config. Undefined when versioning isn't available. */
  async versionStatus(group: string): Promise<GitStatus | undefined> {
    const res = await this.call(this.gp(group, '/version/status'));
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    return (await res.json())?.items?.[0];
  }

    /**
   * Config files in the group's commits that are newer than `commit` (the version the group runs):
   * other people's committed but undeployed changes, which a deploy would make live too.
   * Cribl's /version/files?commit=X lists the files of commit X itself (a tree of path segments),
   * so this walks the group's log (GET /m/<group>/version, newest first, only commits that touch
   * the group) down to the deployed commit. When the deployed commit doesn't touch the group, the
   * Leader log (GET /version) gives its date and every newer group commit counts. Undefined when
   * the log can't be read (older Leaders), so callers say they couldn't check.
   */
  async filesChangedSince(group: string, commit: string): Promise<string[] | undefined> {
    const log = await this.versionLog(this.gp(group, `/version?count=${CHANGED_LOG_WINDOW}`));
    if (!log) return undefined;
    let at = log.findIndex((c) => sameCommit(c.hash, commit));
    if (at < 0) {
      const leader = await this.versionLog(`/version?count=${CHANGED_LOG_WINDOW * 2}`).catch(quiet('api/stream'));
      const dep = leader?.find((c) => sameCommit(c.hash, commit));
      const depAt = dep && gitDate(dep.date);
      if (depAt === undefined) return undefined;
      at = log.findIndex((c) => (gitDate(c.date) ?? Infinity) <= depAt);
      if (at < 0) at = log.length;
    }
    const newer = log.slice(0, at).slice(0, MAX_CHANGED_COMMITS);
    const files = await Promise.all(newer.map((c) => this.commitFilesOf(group, c.hash)));
    return [...new Set(files.flat())].sort();
  }

  /**
   * Commits only the given files in the group (effective config), when the user presses Commit and
   * deploy on the run page after reviewing them. Leader-level commit with the group named in the
   * body, as Cribl's own Terraform provider does (Cribl refuses `effective` without `group`).
   * Returns the commit id, or undefined when there was nothing to commit.
   */
  async commitFiles(group: string, files: string[], message: string): Promise<string | undefined> {
    if (!files.length) throw new Error('No files to commit.');
    const body = JSON.stringify({ message, group, effective: true, files });
    let res = await this.call('/version/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    // Older Leaders: the group-scoped path.
    if (res.status === 404 || res.status === 405) res = await this.call(this.gp(group, '/version/commit'), { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    if (!res.ok) return toError(res);
    const c = (await res.json())?.items?.[0]?.commit;
    return typeof c === 'string' && c ? c : undefined;
  }

  /** Deploys a commit to a Stream Worker Group (POST; the older PATCH forms as a fallback). */
  async deployGroup(group: string, version: string): Promise<void> {
    const path = `/products/stream/groups/${encodeURIComponent(group)}/deploy`;
    const init = { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version }) };
    const res = await this.call(path, { method: 'POST', ...init });
    if (res.ok) return;
    if (res.status !== 404 && res.status !== 405) return toError(res);
    const old = await this.call(path, { method: 'PATCH', ...init });
    if (old.ok) return;
    if (old.status !== 404 && old.status !== 405) return toError(old);
    const legacy = await this.call(`/master/groups/${encodeURIComponent(group)}/deploy`, { method: 'PATCH', ...init });
    if (!legacy.ok) return toError(legacy);
  }

  /**
   * The uncommitted changes to one config file, against the last commit (GET /m/<group>/version/diff
   * ?filename=, Cribl's `git diff HEAD -- file`), as lines starting with +, - or a space. Undefined
   * when Cribl doesn't offer it.
   */
  async versionDiff(group: string, file: string): Promise<string[] | undefined> {
    const res = await this.call(this.gp(group, `/version/diff?commit=HEAD&diffLineLimit=400&filename=${encodeURIComponent(file)}`));
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    return diffLines((await res.json())?.items?.[0]?.diffJson);
  }

  /** The files one commit changed in a group (GET /m/<group>/version/files?commit=<hash>). */
  async commitFilesOf(group: string, commit: string): Promise<string[]> {
    const res = await this.call(this.gp(group, `/version/files?commit=${encodeURIComponent(commit)}`));
    if (!res.ok) return toError(res);
    return filePaths((await res.json())?.items?.[0]?.items);
  }

  /** A git log from GET /version (Leader) or /m/<group>/version: [{hash, date}], newest first. */
  protected async versionLog(path: string): Promise<{ hash: string; date?: string }[] | undefined> {
    const res = await this.call(path);
    if (res.status === 404 || res.status === 501) return undefined;
    if (!res.ok) return toError(res);
    const items: unknown = (await res.json())?.items;
    if (!Array.isArray(items)) return undefined;
    return items
      .map((c) => ({ hash: String((c as { hash?: unknown })?.hash ?? ''), date: (c as { date?: string })?.date }))
      .filter((c) => c.hash);
  }

  /** The config version a group runs. */
  async groupConfigVersion(group: string): Promise<string | undefined> {
    const res = await this.call(`/products/stream/groups/${encodeURIComponent(group)}/configVersion`);
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const v = (await res.json())?.items?.[0];
    return typeof v === 'string' ? v : undefined;
  }
}
