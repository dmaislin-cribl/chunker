

import { agentRequest, cleanKql, kqlRequest, replyText, xContext, type ChatMessage } from './app/billy.js';
import { type DatasetIntelligence, toError } from './api/core.js';
import { newUuid } from './api/util.js';
import { CriblData } from './api/data.js';
// Cribl REST client. Takes the fetch implementation and base URL as inputs so the same code runs:
//   - in the browser:  base = window.CRIBL_API_URL (the platform proxy adds auth)
//   - in the backend:  base = '/api/v1' (the runtime's wrapped fetch adds the capability token)
//   - in tests:        a fake fetch
// Every path used here must be declared in config/policies.yml (policiesOnly / Strict mode).

//
// 1.3.109: split by area into shared/api/: core.ts (types, errors, parsers), base.ts (calls, search
// jobs, discovery), stream.ts (Stream), data.ts (notifications, Lake, Lakehouse, datasets, event size)
// and util.ts. CriblApi extends them in turn and adds Ask Chunker's calls; everything is re-exported here.
export * from './api/core.js';
export * from './api/util.js';
export { CriblBase } from './api/base.js';
export { CriblStream } from './api/stream.js';
export { CriblData, ChangedSinceError } from './api/data.js';

export class CriblApi extends CriblData {
  // ---- Billy (Cribl AI Copilot); see shared/app/billy.ts ---------------------------------------------

  /** Plain English to KQL with Billy's KQL assistant. */
  async billyKql(prompt: string, datasets: string[], currentQuery: string, fields: string[], appId: string, signal?: AbortSignal): Promise<string> {
    const res = await this.call('/ai/q/kql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-context': xContext(appId) },
      body: JSON.stringify(kqlRequest(prompt, datasets, currentQuery, fields)),
      signal,
    });
    if (!res.ok) return toError(res);
    return cleanKql(replyText(await res.text()));
  }

  /** One conversation turn with a Billy chat agent. Returns the assistant's text. */
  async billyChat(agent: string, messages: ChatMessage[], sessionId: string, appId: string, signal?: AbortSignal): Promise<string> {
    const res = await this.call(`/ai/q/agents/${encodeURIComponent(agent)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, application/x-ndjson, text/event-stream', 'x-context': xContext(appId) },
      body: JSON.stringify(agentRequest(messages, sessionId, newUuid())),
      signal,
    });
    if (!res.ok) return toError(res);
    return replyText(await res.text());
  }

  /**
   * Billy with the app's tools as native tools (shared/agent/native.ts): posts the request and
   * returns the open NDJSON response, so the caller can read it as it streams.
   */
  async billyAgent(agent: string, body: unknown, appId: string, signal?: AbortSignal): Promise<Response> {
    const res = await this.call(`/ai/q/agents/${encodeURIComponent(agent)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/x-ndjson, application/json', 'x-context': xContext(appId) },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) return toError(res);
    return res;
  }

  protected intelligence(datasetId: string): string {
    return `/ai/settings/dataset-intelligence/${encodeURIComponent(datasetId)}`;
  }

  /** The Dataset Intelligence file, or undefined when none has been generated. */
  async getIntelligence(datasetId: string): Promise<DatasetIntelligence | undefined> {
    const res = await this.call(this.intelligence(datasetId));
    if (res.status === 404) return undefined;
    if (!res.ok) return toError(res);
    const b = await res.json();
    return { status: b?.status ?? 'processing', content: b?.content, failureReason: b?.failureReason };
  }

  /** Starts the Dataset Intelligence agent (about 2-3 minutes). Returns false when a run is already in progress. */
  async enableIntelligence(datasetId: string): Promise<boolean> {
    const res = await this.call(this.intelligence(datasetId), { method: 'POST' });
    if (res.status === 409) return false;
    if (!res.ok) return toError(res);
    return true;
  }

  /** Removes the Dataset Intelligence file (turns it off). */
  async disableIntelligence(datasetId: string): Promise<void> {
    const res = await this.call(this.intelligence(datasetId), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) return toError(res);
  }

}
