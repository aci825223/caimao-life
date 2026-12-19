import { logRequest, type ServiceTag } from '@/storage/requestLog';

export interface LoggedFetchOptions extends RequestInit {
  service: ServiceTag;
  note?: string;
  timeoutMs?: number;
}

/**
 * Buffered HTTP response whose body has already been read while the timeout
 * AbortController was still armed. Mirrors the subset of the fetch Response
 * API used by the service adapters.
 */
export interface LoggedResponse {
  ok: boolean;
  status: number;
  url: string;
  headers: Headers;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
}

export class CrossOriginRedirectError extends Error {
  targetOrigin: string;
  constructor(targetOrigin: string) {
    super('已阻止跨站重定向');
    this.name = 'CrossOriginRedirectError';
    this.targetOrigin = targetOrigin;
  }
}

/** Log only a structured, safe failure category — never the raw exception text. */
function safeErrorCategory(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'CrossOriginRedirectError') return 'redirect-blocked';
    if (error.name === 'AbortError' || error.name === 'TimeoutError' || /timeout|abort/i.test(error.name)) {
      return 'timeout';
    }
  }
  return 'network';
}

/**
 * fetch() wrapper with:
 *  - a hard AbortController timeout kept active through the FULL body read
 *    (`response.text()`), cleared only in `finally`;
 *  - `cache: 'no-store'` + `Cache-Control: no-cache, no-store` on every request
 *    (classroom queries, library search, reader pages never get cached);
 *  - `credentials: 'omit'` so the native Cookie jar never silently leaks or
 *    resurrects manually-managed cookies across origins;
 *  - sanitized request logging. Never logs bodies, headers, cookies or credentials.
 */
export async function loggedFetch(url: string, options: LoggedFetchOptions): Promise<LoggedResponse> {
  const { service, note, timeoutMs = 8000, ...init } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-cache, no-store');
  if (!headers.has('Pragma')) headers.set('Pragma', 'no-cache');

  try {
    const response = await fetch(url, {
      ...init,
      headers,
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    // Read the full body while the timeout is still armed.
    const body = await response.text();
    logRequest({
      service,
      method,
      url,
      status: response.status,
      ok: response.ok,
      durationMs: Date.now() - started,
      note,
    });
    return {
      ok: response.ok,
      status: response.status,
      url: response.url || url,
      headers: response.headers,
      text: async () => body,
      json: async <T = unknown>() => JSON.parse(body) as T,
    };
  } catch (error) {
    logRequest({
      service,
      method,
      url,
      status: 'error',
      ok: false,
      durationMs: Date.now() - started,
      note: note ? `${note}: ${safeErrorCategory(error)}` : safeErrorCategory(error),
    });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export interface SameOriginFetchHooks {
  /** Called for every same-origin response (redirect hops + final response). */
  onResponse?: (response: LoggedResponse) => void;
  /** Optional dynamic Cookie header provider refreshed on every hop (including 302 redirects). */
  getCookieHeader?: () => string;
  /** Optional guard invoked before every hop (e.g., epoch validation to stop stale requests). */
  guard?: () => void;
  maxRedirects?: number;
}

function urlOrigin(input: string): string {
  try {
    return new URL(input).origin.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Perform a request with `redirect: 'manual'` and only follow same-origin
 * redirects after validating the target origin. 301/302/303 are followed with
 * a GET and NEVER re-send the POST credential body; 307/308 are not replayed.
 */
export async function loggedFetchSameOrigin(
  url: string,
  options: LoggedFetchOptions,
  expectedOrigin: string,
  hooks: SameOriginFetchHooks = {},
): Promise<LoggedResponse> {
  const expected = urlOrigin(expectedOrigin) || expectedOrigin.trim().toLowerCase();
  const maxRedirects = hooks.maxRedirects ?? 3;
  let currentUrl = url;
  let method = (options.method ?? 'GET').toUpperCase();
  let body = options.body;
  let headers = new Headers(options.headers);
  let redirects = 0;

  while (true) {
    hooks.guard?.();
    const origin = urlOrigin(currentUrl);
    if (!origin || origin !== expected) throw new CrossOriginRedirectError(origin || 'invalid');
    if (hooks.getCookieHeader) {
      const nextCookie = hooks.getCookieHeader();
      if (nextCookie) headers.set('Cookie', nextCookie);
      else headers.delete('Cookie');
    }
    const { service, note, timeoutMs, ...rest } = options;
    const response = await loggedFetch(currentUrl, {
      ...rest,
      service,
      note,
      timeoutMs,
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      redirect: 'manual',
    });

    const isRedirectStatus =
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308;
    const location = isRedirectStatus ? response.headers.get('location') : null;
    if (!location) {
      hooks.onResponse?.(response);
      return response;
    }

    let target: URL;
    try {
      target = new URL(location, currentUrl);
    } catch {
      throw new CrossOriginRedirectError('invalid');
    }
    const targetOrigin = target.origin.toLowerCase();
    if ((target.protocol !== 'http:' && target.protocol !== 'https:') || targetOrigin !== expected) {
      throw new CrossOriginRedirectError(targetOrigin);
    }
    if (response.status === 307 || response.status === 308 || redirects >= maxRedirects) {
      hooks.onResponse?.(response);
      return response;
    }
    hooks.onResponse?.(response);
    hooks.guard?.();
    currentUrl = target.toString();
    redirects += 1;
    // 301/302/303 switch to GET: drop the credential-bearing body & content headers.
    method = 'GET';
    body = undefined;
    headers = new Headers(headers);
    headers.delete('Content-Type');
    headers.delete('Content-Length');
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Decode the handful of HTML entities that appear in Chinese school pages. */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code: string) => String.fromCharCode(parseInt(code, 16)));
}

export function stripHtml(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(td|th|tr|div|p|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}
