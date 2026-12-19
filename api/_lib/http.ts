import type { IncomingMessage, ServerResponse } from 'node:http';

export interface ApiRequestLike {
  url?: string;
  query?: Record<string, string | string[] | undefined>;
}

export function getQueryParams(req: ApiRequestLike | IncomingMessage): URLSearchParams {
  const rawUrl = req.url ?? '/';
  const parsed = new URL(rawUrl, 'http://localhost');
  const params = new URLSearchParams(parsed.search);

  const reqWithQuery = req as ApiRequestLike;
  if (reqWithQuery.query && params.size === 0) {
    for (const [key, val] of Object.entries(reqWithQuery.query)) {
      if (typeof val === 'string') {
        params.set(key, val);
      } else if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'string') {
        params.set(key, val[0]);
      }
    }
  }
  return params;
}

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}
