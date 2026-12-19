/**
 * China Construction Bank (建行) 「校园e码通」 electricity query adapter (`TXCODE=YJF004`).
 *
 * Pure module (zero native imports) so it can be unit-tested thoroughly and used
 * by both `electricity.ts` and the Settings cURL one-tap importer.
 *
 * Privacy contract:
 *  - No real user cookies, USERID or SKEY are ever hardcoded;
 *  - Sensitive session fields (`cookie`, `userid`, `skey`) are packed into the
 *    encrypted `token` string stored in expo-secure-store, while non-secret room
 *    routing fields live in `roomBind`.
 */

export const CCB_ELECTRICITY_ENDPOINT = 'https://app.xiaoyuan.ccb.com/LHECISM/B2CMainPlat_00';
export const CCB_ELECTRICITY_ORIGIN = 'https://app.xiaoyuan.ccb.com';
export const CCB_ELECTRICITY_REFERER =
  'https://app.xiaoyuan.ccb.com/EMTSTATIC/DZK2026121101/index2026121101.html';

const CCB_TOKEN_PREFIX = 'ccb-yjf004:';
const CCB_ELECTRICITY_HOST = 'app.xiaoyuan.ccb.com';
const CCB_ELECTRICITY_PATH = '/LHECISM/B2CMainPlat_00';

export interface CcbSessionToken {
  cookie: string;
  userId: string;
  skey: string;
  referer?: string;
}

export interface ParsedCcbCurl {
  endpoint: string;
  token: string;
  roomBind: string;
  roomLabel: string;
  hasCookie: boolean;
  hasUserId: boolean;
  hasSkey: boolean;
}

export interface CcbElectricityResult {
  balanceKwh: number | null;
  balanceAmount: number | null;
  subsidyKwh: number | null;
  subsidyAmount: number | null;
  unitLabel: string | null;
}

/**
 * True ONLY for the exact CCB YJF004 HTTPS endpoint. Rejects other hosts,
 * protocol downgrades / non-HTTPS schemes, embedded URL credentials, explicit
 * ports, query/fragment data, trailing slashes and forged/relative paths.
 */
export function isCcbElectricityEndpoint(rawUrl: string | null | undefined): boolean {
  const value = (rawUrl ?? '').trim();
  if (!value || !/^https:\/\//i.test(value)) return false;
  const afterScheme = value.slice(value.indexOf('://') + 3);
  const slash = afterScheme.indexOf('/');
  if (slash <= 0) return false;
  const rawAuthority = afterScheme.slice(0, slash);
  const rawPath = afterScheme.slice(slash);
  if (rawAuthority.toLowerCase() !== CCB_ELECTRICITY_HOST) return false;
  if (rawPath !== CCB_ELECTRICITY_PATH) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username !== '' || parsed.password !== '') return false;
    if (parsed.hostname !== CCB_ELECTRICITY_HOST) return false;
    if (parsed.port !== '') return false;
    if (parsed.pathname !== CCB_ELECTRICITY_PATH) return false;
    if (parsed.search !== '' || parsed.hash !== '') return false;
    return parsed.origin === CCB_ELECTRICITY_ORIGIN && `${parsed.origin}${parsed.pathname}` === CCB_ELECTRICITY_ENDPOINT;
  } catch {
    return false;
  }
}

/**
 * True when a token is a CCB session credential (packed importer token, legacy
 * raw CCB cookie or session JSON). Such credentials must never be sent through
 * the generic JSON endpoint branch.
 */
export function isCcbSessionToken(rawToken: string | null | undefined): boolean {
  const value = (rawToken ?? '').trim();
  if (!value) return false;
  if (value.toLowerCase().startsWith(CCB_TOKEN_PREFIX)) return true;
  if (/CCBIBS1=|tgw_l7_route=/i.test(value)) return true;
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value) as Record<string, unknown> | null;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
      return Object.keys(parsed).some((key) => {
        const lower = key.toLowerCase();
        return lower === 'cookie' || lower === 'userid' || lower === 'skey';
      });
    } catch {
      return false;
    }
  }
  return false;
}

export function encodeCcbSessionToken(session: CcbSessionToken): string {
  const payload: CcbSessionToken = {
    cookie: session.cookie.trim(),
    userId: session.userId.trim(),
    skey: session.skey.trim(),
    ...(session.referer?.trim() ? { referer: session.referer.trim() } : {}),
  };
  return `${CCB_TOKEN_PREFIX}${JSON.stringify(payload)}`;
}

export function decodeCcbSessionToken(rawToken: string | null | undefined): CcbSessionToken | null {
  const value = (rawToken ?? '').trim();
  if (!value) return null;
  if (value.startsWith(CCB_TOKEN_PREFIX)) {
    try {
      const parsed = JSON.parse(value.slice(CCB_TOKEN_PREFIX.length)) as Partial<CcbSessionToken>;
      if (parsed && typeof parsed === 'object') {
        return {
          cookie: String(parsed.cookie ?? '').trim(),
          userId: String(parsed.userId ?? '').trim(),
          skey: String(parsed.skey ?? '').trim(),
          referer: parsed.referer ? String(parsed.referer).trim() : undefined,
        };
      }
    } catch {
      return null;
    }
  }
  // Also tolerate a raw JSON object or a raw Cookie string pasted manually.
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value) as Record<string, unknown>;
      return {
        cookie: String(parsed.cookie ?? parsed.Cookie ?? '').trim(),
        userId: String(parsed.userId ?? parsed.USERID ?? '').trim(),
        skey: String(parsed.skey ?? parsed.SKEY ?? '').trim(),
        referer: parsed.referer ? String(parsed.referer).trim() : undefined,
      };
    } catch {
      return null;
    }
  }
  if (/CCBIBS1=|tgw_l7_route=/i.test(value)) {
    return { cookie: value, userId: '', skey: '' };
  }
  return null;
}

// ── Shell-aware cURL parser (Windows cmd `^` + POSIX `\`) ───────────────────

function tokenizeCurl(raw: string): string[] {
  // Collapse Windows `^` and POSIX `\` line continuations first.
  const normalized = raw
    .replace(/\^\r?\n/g, ' ')
    .replace(/\\\r?\n/g, ' ')
    .replace(/\r?\n/g, ' ');

  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < normalized.length) {
        i += 1;
        current += normalized[i];
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

const CCB_ROOM_KEYS = new Set([
  'BRANCHID',
  'SERVLET_NAME',
  'CCB_IBSVersion',
  'PT_STYLE',
  'TXCODE',
  'areaid',
  'areaname',
  'buildingid',
  'buildingname',
  'floorid',
  'floorname',
  'room',
  'roomid',
  'PayType',
  'area',
  'ykt_id',
]);

/**
 * Parse a Reqable / Chrome DevTools / Charles cURL snippet for CCB 「校园e码通」
 * into `{ endpoint, token, roomBind, roomLabel }` ready for `ElectricitySettings`.
 */
export function parseCcbElectricityCurl(rawCurl: string): ParsedCcbCurl | null {
  const trimmed = (rawCurl ?? '').trim();
  if (!trimmed || !/curl\b/i.test(trimmed)) return null;

  const tokens = tokenizeCurl(trimmed);
  let endpoint = '';
  let cookie = '';
  let referer = '';
  const formParams = new Map<string, string>();

  const ingestFormPair = (pair: string, encoded: boolean) => {
    const eq = pair.indexOf('=');
    if (eq <= 0) return;
    const rawKey = pair.slice(0, eq).trim();
    const rawVal = pair.slice(eq + 1);
    const decode = (s: string) => {
      if (!encoded) return s;
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    const key = decode(rawKey);
    const val = decode(rawVal);
    if (key) formParams.set(key, val);
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === '-H' || tok === '--header') {
      const header = tokens[++i] ?? '';
      const colon = header.indexOf(':');
      if (colon > 0) {
        const name = header.slice(0, colon).trim().toLowerCase();
        const val = header.slice(colon + 1).trim();
        if (name === 'cookie') cookie = val;
        else if (name === 'referer') referer = val;
      }
      continue;
    }
    if (tok === '-b' || tok === '--cookie') {
      cookie = tokens[++i] ?? '';
      continue;
    }
    if (tok === '--data-urlencode') {
      ingestFormPair(tokens[++i] ?? '', false);
      continue;
    }
    if (tok === '-d' || tok === '--data' || tok === '--data-raw' || tok === '--data-binary') {
      const body = tokens[++i] ?? '';
      for (const part of body.split('&')) {
        if (part) ingestFormPair(part, true);
      }
      continue;
    }
    if (tok === '--url') {
      endpoint = tokens[++i] ?? '';
      continue;
    }
    if (!endpoint && /^https?:\/\//i.test(tok)) {
      endpoint = tok;
    }
  }

  if (!endpoint || !isCcbElectricityEndpoint(endpoint)) return null;

  const userId = (formParams.get('USERID') ?? '').trim();
  const skey = (formParams.get('SKEY') ?? '').trim();

  const roomParams = new URLSearchParams();
  for (const [k, v] of formParams.entries()) {
    if (CCB_ROOM_KEYS.has(k)) roomParams.set(k, v);
  }
  if (!roomParams.has('TXCODE')) roomParams.set('TXCODE', 'YJF004');
  if (!roomParams.has('PayType')) roomParams.set('PayType', 'elec');

  const labelParts = [
    formParams.get('areaname')?.trim(),
    formParams.get('buildingname')?.trim(),
    formParams.get('room')?.trim(),
  ].filter(Boolean);
  const roomLabel = labelParts.join(' ') || '我的宿舍';

  const token = encodeCcbSessionToken({
    cookie,
    userId,
    skey,
    referer: referer || undefined,
  });

  return {
    endpoint,
    token,
    roomBind: roomParams.toString(),
    roomLabel,
    hasCookie: Boolean(cookie),
    hasUserId: Boolean(userId),
    hasSkey: Boolean(skey),
  };
}

/** Build the exact form-encoded POST headers and body for CCB YJF004. */
export function buildCcbElectricityRequest(
  endpoint: string,
  rawToken: string,
  roomBind: string,
): { headers: Record<string, string>; body: string; hasAuth: boolean } {
  if (!isCcbElectricityEndpoint(endpoint)) {
    throw new Error('建行校园e码通 Endpoint 不是受信任的精确 HTTPS 地址');
  }
  const session = decodeCcbSessionToken(rawToken);
  const params = new URLSearchParams();

  // Sensible CCB YJF004 defaults; overridden by saved roomBind params.
  params.set('BRANCHID', '555000000');
  params.set('SERVLET_NAME', 'B2CMainPlat_00');
  params.set('CCB_IBSVersion', 'V6');
  params.set('PT_STYLE', '10');
  params.set('TXCODE', 'YJF004');
  params.set('PayType', 'elec');

  const trimmedBind = (roomBind ?? '').trim();
  if (trimmedBind) {
    const parsedBind = new URLSearchParams(trimmedBind.replace(/^\?/, ''));
    for (const [k, v] of parsedBind.entries()) {
      // Never allow stale secrets inside roomBind to override encrypted session fields.
      if (k.toUpperCase() === 'USERID' || k.toUpperCase() === 'SKEY') continue;
      params.set(k, v);
    }
  }
  if (session?.userId) params.set('USERID', session.userId);
  if (session?.skey) params.set('SKEY', session.skey);

  let origin = CCB_ELECTRICITY_ORIGIN;
  try {
    origin = new URL(endpoint).origin;
  } catch {
    // keep default origin
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json, text/plain, */*',
    Origin: origin,
    Referer: session?.referer || CCB_ELECTRICITY_REFERER,
    'User-Agent':
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Mobile MicroMessenger/8.0',
  };
  if (session?.cookie) headers.Cookie = session.cookie;

  const hasAuth = Boolean(session && (session.cookie || (session.userId && session.skey)));
  return { headers, body: params.toString(), hasAuth };
}

const CURRENCY_UNIT_RE = /[元￥¥]|人民币|rmb|cny|yuan/i;
const ENERGY_UNIT_RE = /度|kwh|kw·h|千瓦时/i;

function toFinite(value: unknown, kind: 'energy' | 'amount' = 'energy'): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // Currency-labelled values are never kWh, and energy-labelled values are never money.
    if (kind === 'energy' && CURRENCY_UNIT_RE.test(trimmed)) return null;
    if (kind === 'amount' && ENERGY_UNIT_RE.test(trimmed)) return null;
    const cleaned = trimmed.replace(/[度元￥¥,\s]|kwh|kw·h/gi, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const CCB_SESSION_EXPIRED_CODES = new Set([
  '0130Z1108006',
  '0130Z1108007',
  '0130Z1108009',
  '0130Z1108912',
]);

function firstNonEmptyString(...values: unknown[]): string {
  for (const val of values) {
    if (val === undefined || val === null) continue;
    const text = String(val).trim();
    if (text) return text;
  }
  return '';
}

/**
 * Inspect a CCB YJF004 JSON response.
 * Returns `{ ok: true, result }` or `{ ok: false, errorMessage, sessionExpired }`.
 */
export function parseCcbElectricityResponse(
  payload: unknown,
):
  | { ok: true; result: CcbElectricityResult }
  | { ok: false; errorMessage: string; sessionExpired: boolean } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errorMessage: '建行校园e码通返回数据格式异常', sessionExpired: false };
  }
  const root = payload as Record<string, unknown>;
  const status = root.status !== undefined && root.status !== null ? String(root.status).trim() : '';
  const errorCode = firstNonEmptyString(root.ERRORCODE, root.errcode, root.ERRCODE);
  const errorMsg = firstNonEmptyString(root.msg, root.errmsg, root.ERRORMSG);

  if (
    (status && status !== '0' && status !== '00') ||
    (errorCode && errorCode !== '0' && errorCode !== '00' && errorCode !== '000000')
  ) {
    const sessionExpired =
      CCB_SESSION_EXPIRED_CODES.has(errorCode) ||
      /超时|过期|重新登录|失效|会话|非法|历史页面|skey|session|login/i.test(`${errorCode} ${errorMsg}`);
    return {
      ok: false,
      errorMessage: errorMsg || `校园e码通返回错误（${errorCode || status}）`,
      sessionExpired,
    };
  }

  const data =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  // Variant B: surplusList array ([{ typeName, surplus, amount, subsidy, subsidyAmount }])
  let balanceKwh: number | null = null;
  let balanceAmount: number | null = null;
  let subsidyKwh: number | null = null;
  let subsidyAmount: number | null = null;

  if (Array.isArray(data.surplusList) && data.surplusList.length > 0) {
    const first = data.surplusList[0] as Record<string, unknown> | undefined;
    if (first && typeof first === 'object') {
      balanceKwh = toFinite(first.surplus ?? first.bal ?? first.merterage, 'energy');
      balanceAmount = toFinite(first.amount ?? first.mainFare, 'amount');
      subsidyKwh = toFinite(first.subsidy ?? first.subsidy_bal, 'energy');
      subsidyAmount = toFinite(first.subsidyAmount ?? first.subsidy_main, 'amount');
    }
  }

  // Variant A: flat fields (bal, merterage, mainFare, subsidy_bal, subsidy_main)
  if (balanceKwh === null) {
    balanceKwh = toFinite(data.bal ?? data.merterage ?? data.surplus ?? data.SYDL, 'energy');
  }
  if (balanceAmount === null) {
    balanceAmount = toFinite(data.mainFare ?? data.amount ?? data.baseBalance, 'amount');
  }
  if (subsidyKwh === null) {
    subsidyKwh = toFinite(data.subsidy_bal ?? data.subsidy, 'energy');
  }
  if (subsidyAmount === null) {
    subsidyAmount = toFinite(data.subsidy_main ?? data.subsidyAmount, 'amount');
  }

  const unitLabel = String(data.mertUnit ?? data.meterflag ?? '').trim() || null;

  if (balanceKwh === null && balanceAmount === null && subsidyKwh === null) {
    return {
      ok: false,
      errorMessage: '未在校园e码通响应中找到剩余电量字段，会话可能已过期',
      sessionExpired: true,
    };
  }

  return {
    ok: true,
    result: {
      balanceKwh,
      balanceAmount,
      subsidyKwh,
      subsidyAmount,
      unitLabel,
    },
  };
}
