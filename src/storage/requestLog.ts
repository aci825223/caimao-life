/**
 * In-memory, sanitized request logger. OFF by default and never persisted.
 *
 * Privacy contract:
 *  - URLs are stored as sanitized `scheme://host/path-template?<allowlisted
 *    non-sensitive query keys only>`: search keywords, barcodes, checksums,
 *    tokens, signatures, portal client IP / MAC and long numeric path IDs are
 *    always replaced with `***`;
 *  - notes / error strings are scrubbed of credentials, URLs with queries,
 *    barcodes, keywords, long numeric IDs, IPv4 addresses and MAC addresses.
 */

export type ServiceTag = 'academic' | 'library' | 'electricity' | 'campusnet';

export interface RequestLogEntry {
  id: number;
  at: number;
  service: ServiceTag;
  method: string;
  /** Sanitized URL (allowlisted non-sensitive query values only; everything else is ***). */
  url: string;
  status: number | 'error' | 'skipped';
  ok: boolean;
  durationMs: number;
  note?: string;
}

const MAX_ENTRIES = 80;

/**
 * Query keys that carry no user data and are safe to keep verbatim.
 * Everything else — including title / q / keyword / barcode / checksum /
 * token / signature / wlanuserip / mac / usermac / vlan — is redacted.
 */
const ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set([
  'page',
  'curpage',
  'displaypg',
  'pagesize',
  'doctype',
  'showmode',
  'sort',
  'orderby',
  'with_ebook',
  'lang',
  'size',
  'method',
]);

const SAFE_QUERY_VALUE = /^[A-Za-z0-9_.-]{1,24}$/;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const MAC_RE = /\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g;

let enabled = false;
let nextId = 1;
let entries: RequestLogEntry[] = [];
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function isRequestLogEnabled(): boolean {
  return enabled;
}

export function setRequestLogEnabled(value: boolean): void {
  enabled = value;
  emit();
}

export function subscribeRequestLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Stable snapshot reference for useSyncExternalStore. */
export function getRequestLogSnapshot(): RequestLogEntry[] {
  return entries;
}

export function clearRequestLogs(): void {
  entries = [];
  emit();
}

const SENSITIVE_KEY_PATTERN =
  'password|passwd|pwd|token|access_token|refresh_token|id_token|cookie|set-cookie|authorization|secret|sign|signature|checksum|barcode|title|keyword|keywords|q|wlanuserip|wlanacip|userip|usermac|mac|ssid|vlan|session|sessionid|jsessionid|phpsessid|userid|skey|ccbibs1|tgw_l7_route';

/** Scrub credentials, keywords, barcodes, IPs and long numeric IDs from free-form text. */
export function sanitizeLogText(input: string, maxLength: number = 240): string {
  let text = String(input ?? '');
  // Scheme credentials first so "Authorization: Bearer <token>" is fully scrubbed.
  text = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***');
  text = text.replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic ***');
  // Redact any embedded URL (query parameters, path IDs, user-info).
  text = text.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => redactUrl(match));
  // JSON / quoted key:value pairs such as {"password":"hunter2","token":"abc"}.
  text = text.replace(
    new RegExp(`(["'](?:${SENSITIVE_KEY_PATTERN})["']\\s*:\\s*)(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|[^,}\\]\\s]+)`, 'gi'),
    '$1"***"',
  );
  // Multi-cookie / Set-Cookie header blobs (e.g. "Cookie: a=b; c=d; Path=/").
  text = text.replace(
    /(^|[\s,;(])((?:set-)?cookie)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi,
    (_match, prefix: string, key: string) => `${prefix}${key}=***`,
  );
  // Key=value / key: value pairs (quoted or bare) for sensitive or user-identifying fields.
  text = text.replace(
    new RegExp(`(${SENSITIVE_KEY_PATTERN})\\s*[=:]\\s*("[^"]*"|'[^']*'|[^&\\s;,"']+)`, 'gi'),
    '$1=***',
  );
  // IPv4 / MAC addresses (portal client IPs, device MACs).
  text = text.replace(IPV4_RE, '***');
  text = text.replace(MAC_RE, '***');
  // Long hex strings (checksums / signatures / tokens).
  text = text.replace(/\b[a-f0-9]{16,}\b/gi, '***');
  // Long numeric IDs / barcodes / student numbers (5+ digits).
  text = text.replace(/\b\d{5,}\b/g, (match) => `${match.slice(0, 2)}***${match.slice(-2)}`);
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function sanitizePath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => {
      if (!segment) return segment;
      return segment
        .replace(IPV4_RE, '***')
        .replace(MAC_RE, '***')
        .replace(/\d{5,}/g, '***')
        .replace(/[a-f0-9]{16,}/gi, '***');
    })
    .join('/');
}

/** Redact user-info, path IDs and all query values except allowlisted non-sensitive keys. */
export function redactUrl(rawUrl: string): string {
  const input = String(rawUrl ?? '');
  const hashIndex = input.indexOf('#');
  const withoutHash = hashIndex >= 0 ? input.slice(0, hashIndex) : input;
  const queryIndex = withoutHash.indexOf('?');
  const rawBase = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const query = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : '';

  const schemeMatch = rawBase.match(/^([a-z][a-z0-9+.-]*:\/\/)([^/]*)(.*)$/i);
  let cleanBase: string;
  if (schemeMatch) {
    const [, scheme, authority, rest] = schemeMatch;
    // Strip userinfo (user:pass@) and sanitize the path portion.
    const host = authority.includes('@') ? `***@${authority.slice(authority.lastIndexOf('@') + 1)}` : authority;
    const pathIndex = rest.indexOf('/');
    const path = pathIndex >= 0 ? sanitizePath(rest.slice(pathIndex)) : rest;
    cleanBase = `${scheme}${host}${path}`;
  } else {
    cleanBase = sanitizePath(rawBase);
  }
  if (!query) return cleanBase;

  const cleanSegments: string[] = [];
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const rawKey = eq >= 0 ? part.slice(0, eq) : part;
    const rawValue = eq >= 0 ? part.slice(eq + 1) : '';
    let decodedKey = rawKey;
    try {
      decodedKey = decodeURIComponent(rawKey);
    } catch {
      // keep raw key
    }
    const lowerKey = decodedKey.toLowerCase();
    // Drop every non-allowlisted query segment entirely (including valueless
    // segments like ?rawsecret).
    if (!ALLOWED_QUERY_KEYS.has(lowerKey)) continue;
    if (eq < 0) {
      cleanSegments.push(rawKey);
      continue;
    }
    cleanSegments.push(SAFE_QUERY_VALUE.test(rawValue) ? `${rawKey}=${rawValue}` : `${rawKey}=***`);
  }
  const cleanQuery = cleanSegments.join('&');

  return cleanQuery ? `${cleanBase}?${cleanQuery}` : cleanBase;
}

export interface LogRequestInput {
  service: ServiceTag;
  method: string;
  url: string;
  status: number | 'error' | 'skipped';
  ok: boolean;
  durationMs: number;
  note?: string;
  at?: number;
}

export function logRequest(input: LogRequestInput): void {
  if (!enabled) return;
  const entry: RequestLogEntry = {
    id: nextId++,
    at: input.at ?? Date.now(),
    service: input.service,
    method: input.method.toUpperCase(),
    url: redactUrl(input.url),
    status: input.status,
    ok: input.ok,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    note: input.note ? sanitizeLogText(input.note) : undefined,
  };
  entries = [...entries.slice(-(MAX_ENTRIES - 1)), entry];
  emit();
}
