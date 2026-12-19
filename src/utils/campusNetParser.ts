/**
 * Lemon WiFi dynamic Captive Portal 302 Location parser + probe state machine.
 * Pure functions only — network I/O happens in src/services/campusNet.ts.
 */

export type NetStatus = 'online' | 'unauth' | 'offline';

export interface ParsedPortal {
  /** Full 302 Location URL (portal authentication page). */
  portalUrl: string;
  /** scheme://host[:port] of the portal. */
  origin: string;
  host: string;
  /** Client IP assigned by the campus network. */
  userIp: string | null;
  /** Normalised MAC address (AA-BB-CC-DD-EE-FF after formatting). */
  mac: string | null;
  vlan: string | null;
  /** BRAS / AC IP. */
  brasIp: string | null;
  /** BRAS / AC name. */
  brasName: string | null;
  ssid: string | null;
  /** Raw decoded query parameters for login / debugging. */
  params: Record<string, string>;
}

const PARAM_ALIASES: Record<'userIp' | 'mac' | 'vlan' | 'brasIp' | 'brasName' | 'ssid', string[]> = {
  userIp: ['wlanuserip', 'userip', 'wlan_user_ip', 'client_ip', 'user_ip', 'ip', 'uip', 'wlanusrip'],
  mac: ['usermac', 'mac', 'wlanusermac', 'user_mac', 'wlan_user_mac', 'client_mac', 'umac', 'usermacaddr'],
  vlan: ['vlan', 'vlanid', 'vlan_id', 'wlan_vlan_id', 'wlanvlanid', 'vlans'],
  brasIp: ['wlanacip', 'brasip', 'nasip', 'acip', 'wlan_ac_ip', 'bras_ip', 'nas_ip', 'wlanacipaddr'],
  brasName: ['wlanacname', 'brasname', 'nasname', 'acname', 'wlan_ac_name', 'bras_name', 'nas_name'],
  ssid: ['ssid', 'wlan_ssid', 'wlanssid', 'essid'],
};

function pick(params: Record<string, string>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = params[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

/** Normalise "aa:bb:cc:dd:ee:ff" / "aabb.ccdd.eeff" / "AABBCCDDEEFF" → "AA-BB-CC-DD-EE-FF". */
export function normalizeMac(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const hex = raw.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length !== 12) return raw.trim().toUpperCase() || null;
  return hex.match(/.{2}/g)!.join('-');
}

function decodeQuery(url: URL): Record<string, string> {
  const params: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    const normalizedKey = key.toLowerCase();
    if (!(normalizedKey in params)) params[normalizedKey] = value;
  });
  return params;
}

/** Normalise a portal origin (scheme://host[:port]) to lowercase; '' when invalid. */
export function normalizePortalOrigin(origin: string | null | undefined): string {
  const raw = (origin ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin.toLowerCase();
  } catch {
    return '';
  }
}

/** Campus-verified host suffixes: school-owned domains are considered trusted portal hosts. */
const CAMPUS_VERIFIED_HOST_SUFFIXES = ['.gdcmxy.edu.cn'] as const;
const CAMPUS_VERIFIED_HOSTS = new Set(['gdcmxy.edu.cn']);

/**
 * Whether saved campusNet credentials may be submitted to this portal origin.
 * Trust requires EITHER:
 *  - an explicit user-trusted origin saved in settings, OR
 *  - a campus-verified host pattern (*.gdcmxy.edu.cn).
 * Arbitrary redirect origins are never trusted implicitly.
 */
export function isPortalOriginTrusted(origin: string | null | undefined, trustedOrigins: readonly string[] = []): boolean {
  const normalized = normalizePortalOrigin(origin);
  if (!normalized) return false;
  const trusted = trustedOrigins.map((item) => normalizePortalOrigin(item)).filter(Boolean);
  if (trusted.includes(normalized)) return true;
  try {
    const host = new URL(normalized).hostname.toLowerCase();
    if (CAMPUS_VERIFIED_HOSTS.has(host)) return true;
    return CAMPUS_VERIFIED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

/**
 * Parse the Location header returned by a captive-portal probe.
 * Returns null when the location is not a valid http(s) URL or is a known
 * "internet works" success URL rather than a portal.
 */
export function parseCaptivePortalLocation(location: string | null | undefined): ParsedPortal | null {
  if (!location) return null;
  let url: URL;
  try {
    url = new URL(location.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const host = url.hostname.toLowerCase();
  if (isConnectivityCheckUrl(location)) return null;

  const params = decodeQuery(url);
  const mac = normalizeMac(pick(params, PARAM_ALIASES.mac));

  return {
    portalUrl: url.toString(),
    origin: url.origin,
    host,
    userIp: pick(params, PARAM_ALIASES.userIp),
    mac,
    vlan: pick(params, PARAM_ALIASES.vlan),
    brasIp: pick(params, PARAM_ALIASES.brasIp),
    brasName: pick(params, PARAM_ALIASES.brasName),
    ssid: pick(params, PARAM_ALIASES.ssid),
    params,
  };
}

const INTERNET_SUCCESS_HOSTS = [
  'captive.apple.com',
  'www.apple.com',
  'connectivitycheck.gstatic.com',
  'clients3.google.com',
  'www.msftconnecttest.com',
  'detectportal.firefox.com',
  'www.gstatic.com',
];

function isConnectivityCheckUrl(location: string): boolean {
  try {
    const url = new URL(location);
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();
    return (
      INTERNET_SUCCESS_HOSTS.includes(host) &&
      (path.includes('success') || path.includes('hotspot-detect') || path.includes('generate_204'))
    );
  } catch {
    return false;
  }
}

/** Resolve a possibly-relative candidate URL against a base URL; null when invalid. */
export function resolveCandidateUrl(candidate: string | null | undefined, baseUrl?: string | null): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim().replace(/[),.;]+$/, '');
  if (!trimmed) return null;
  try {
    const absolute = new URL(trimmed);
    if (absolute.protocol !== 'http:' && absolute.protocol !== 'https:') return null;
    return absolute.toString();
  } catch {
    if (!baseUrl) return null;
    try {
      const base = new URL(baseUrl);
      const resolved = new URL(trimmed, base);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
      return resolved.toString();
    } catch {
      return null;
    }
  }
}

/**
 * Extract a redirect target from a portal HTML page: meta refresh, JS
 * location assignment / replace / href, or an absolute portal-hint URL.
 * Captured URL groups are resolved against `baseUrl` (relative URLs allowed).
 */
export function extractPortalCandidateFromBody(body: string, baseUrl?: string | null): string | null {
  if (!body) return null;
  const patterns: RegExp[] = [
    // <meta http-equiv="refresh" content="0;url=...">
    /<meta[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*?url\s*=\s*([^"';\s>]+)/i,
    /<meta[^>]*content\s*=\s*["'][^"']*?url\s*=\s*([^"';\s>]+)[^>]*http-equiv\s*=\s*["']?refresh["']?/i,
    // window.location.href = "..." / location = '...' / location.href = "..."
    /(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i,
    // location.replace("...") / location.assign("...")
    /(?:window\.)?location\.(?:replace|assign)\s*\(\s*["']([^"']+)["']\s*\)/i,
    // url = "..." (generic portal script)
    /\burl\s*[=:]\s*["']([^"']+)["']/i,
    // Explicit captive portal login form action.
    /<form[^>]*action\s*=\s*["']([^"']+)["']/i,
  ];
  for (const pattern of patterns) {
    const match = body.match(pattern);
    const candidate = match?.[1];
    const resolved = resolveCandidateUrl(candidate, baseUrl);
    if (resolved) return resolved;
  }
  // Absolute URL containing a portal hint keyword.
  const absolute = body.match(/https?:\/\/[^\s"'<>]+(?:eportal|wlanuserip|usermac|portal|lemon)[^\s"'<>]*/i);
  return resolveCandidateUrl(absolute?.[0], baseUrl);
}

/** Explicit captive-portal form signature (login form with password / portal hints). */
function hasExplicitPortalForm(body: string): boolean {
  if (!/<form\b/i.test(body)) return false;
  return /type\s*=\s*["']?password["']?/i.test(body) || /eportal|wlanuserip|usermac|lemon/i.test(body);
}

function sameUrl(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    const pathA = ua.pathname.replace(/\/+$/, '');
    const pathB = ub.pathname.replace(/\/+$/, '');
    return ua.origin === ub.origin && pathA === pathB && ua.search === ub.search;
  } catch {
    return a === b;
  }
}

/** Apple's explicit captive-portal "Success" response (plain or wrapped in its standard HTML template). */
export function isAppleSuccessBody(body: string): boolean {
  const trimmed = (body ?? '').trim();
  if (!trimmed) return false;
  if (/^success$/i.test(trimmed)) return true;
  const hasTitle = /<title>\s*success\s*<\/title>/i.test(trimmed);
  const hasBody = /<body[^>]*>\s*success\s*<\/body>/i.test(trimmed);
  return hasTitle && hasBody;
}

export interface CaptiveProbeInput {
  /** HTTP status returned by the manual probe; 0 = no response. */
  status: number;
  /** Location header (array or single value). */
  location?: string | string[] | null;
  /** Final URL after the probe request, when available. */
  finalUrl?: string | null;
  /** URL that was actually probed (used as base for relative redirects). */
  probeUrl?: string | null;
  /** Response body snippet when available. */
  body?: string | null;
  /** Transport error flag (DNS / timeout / refused). */
  failed?: boolean;
}

export interface CaptiveProbeClassification {
  status: NetStatus;
  portal: ParsedPortal | null;
  location: string | null;
  reason: string;
}

function firstHeader(value: string | string[] | null | undefined): string | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

/**
 * Captive-portal probe state machine:
 *  - transport failure / status 0                      → offline
 *  - 3xx with a portal Location                        → unauth (portal parsed)
 *  - 3xx to a non-portal URL                           → unauth (redirect)
 *  - 204                                               → online
 *  - 200 with Apple's explicit "Success" body          → online
 *  - 200 with a portal page (meta/JS redirect/hints)   → unauth
 *  - any other 200 HTML page                           → unauth (NOT online)
 */
export function classifyCaptiveProbe(input: CaptiveProbeInput): CaptiveProbeClassification {
  if (input.failed || !input.status) {
    return { status: 'offline', portal: null, location: null, reason: 'no-response' };
  }

  const baseUrl = input.probeUrl ?? input.finalUrl ?? null;
  const locationHeader = firstHeader(input.location);
  const resolvedLocation = resolveCandidateUrl(locationHeader, baseUrl);
  const isRedirect = input.status >= 300 && input.status < 400;

  if (isRedirect) {
    const target = resolvedLocation ?? resolveCandidateUrl(input.finalUrl, baseUrl) ?? input.finalUrl ?? null;
    // A redirect (even to a connectivity-check URL) is NOT proof of internet access:
    // only 204 or Apple's explicit "Success" body may classify as online.
    const portal = parseCaptivePortalLocation(target);
    if (portal) {
      return { status: 'unauth', portal, location: portal.portalUrl, reason: 'portal-redirect' };
    }
    if (target) {
      return { status: 'unauth', portal: null, location: target, reason: 'redirect' };
    }
    return { status: 'offline', portal: null, location: null, reason: 'empty-redirect' };
  }

  if (input.status === 204) {
    return { status: 'online', portal: null, location: null, reason: 'no-content' };
  }

  const body = input.body ?? '';

  if (input.status === 200 && isAppleSuccessBody(body)) {
    return { status: 'online', portal: null, location: null, reason: 'success-body' };
  }

  if (input.status >= 200 && input.status < 300) {
    const candidate = extractPortalCandidateFromBody(body, baseUrl);
    const finalUrl = (input.finalUrl ?? '').trim();
    // A "final URL" equal to the probe URL is NOT a redirect. Only a real
    // redirect target may become a portal; an ordinary 200 page on 5.5.5.5
    // must never manufacture a fake portal object on the probe origin.
    const actualFinalRedirect =
      finalUrl !== '' && !(input.probeUrl && sameUrl(finalUrl, input.probeUrl));
    const portal =
      parseCaptivePortalLocation(candidate) ??
      (actualFinalRedirect ? parseCaptivePortalLocation(finalUrl) : null);
    const looksLikePortal = portal !== null || candidate !== null || hasExplicitPortalForm(body);
    if (looksLikePortal) {
      return {
        status: 'unauth',
        portal,
        location: portal?.portalUrl ?? candidate ?? (actualFinalRedirect ? finalUrl : null),
        reason: 'portal-page',
      };
    }
    // Arbitrary 200 HTML is never proof of internet access: only 204 or the
    // explicit Apple "Success" response may classify as online.
    return {
      status: 'unauth',
      portal: null,
      location: input.probeUrl ?? (finalUrl || baseUrl || null),
      reason: 'unrecognized-page',
    };
  }

  return { status: 'offline', portal: null, location: null, reason: `http-${input.status}` };
}

/** Build the standard query string passed to the eportal login interface. */
export function buildPortalQueryString(portal: ParsedPortal): string {
  try {
    const url = new URL(portal.portalUrl);
    const query = url.search.startsWith('?') ? url.search.slice(1) : url.search;
    return query;
  } catch {
    return '';
  }
}
