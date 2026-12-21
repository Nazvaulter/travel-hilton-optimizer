import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SerpQuotaStatusResponse } from '../src/types/optimizer.ts';
import { getQueryParams, sendJson } from './_lib/http.ts';
import { getSerpApiQuotaStatus, type SerpQuotaPolicyConfig } from './_lib/serpQuotaGuard.ts';

export async function queryQuotaProxy(params?: {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  refresh?: boolean;
  policy?: SerpQuotaPolicyConfig;
}): Promise<SerpQuotaStatusResponse> {
  return getSerpApiQuotaStatus({
    apiKey: params?.apiKey,
    fetchImpl: params?.fetchImpl,
    nowMs: params?.nowMs,
    forceRefresh: params?.refresh,
    policy: params?.policy,
  });
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const q = getQueryParams(req);
  const refresh = q.get('refresh') === '1' || q.get('refresh') === 'true';

  const result = await queryQuotaProxy({ refresh });
  sendJson(res, 200, result);
}
