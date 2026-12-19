import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined),
  isAvailableAsync: vi.fn(async () => true),
}));

import {
  clearRequestLogs,
  getRequestLogSnapshot,
  isRequestLogEnabled,
  logRequest,
  redactUrl,
  sanitizeLogText,
  setRequestLogEnabled,
} from '@/storage/requestLog';
import { maskAccount, identityFingerprint } from '@/storage/credentials';

describe('requestLog privacy', () => {
  beforeEach(() => {
    setRequestLogEnabled(false);
    clearRequestLogs();
  });

  it('is OFF by default and records nothing until enabled', () => {
    expect(isRequestLogEnabled()).toBe(false);
    logRequest({ service: 'academic', method: 'get', url: 'http://jw.gdcmxy.edu.cn/jwxtjs/', status: 200, ok: true, durationMs: 12 });
    expect(getRequestLogSnapshot()).toHaveLength(0);
  });

  it('stores sanitized entries only when enabled, newest last, capped at 80', () => {
    setRequestLogEnabled(true);
    for (let i = 0; i < 90; i += 1) {
      logRequest({
        service: 'library',
        method: 'post',
        url: `http://lib.gdcmxy.edu.cn:8080/reader/login.php?passwd=secret${i}&page=1`,
        status: 200,
        ok: true,
        durationMs: 10,
        note: `password=topsecret${i} cookie=JSESSIONID=abc${i}`,
      });
    }
    const entries = getRequestLogSnapshot();
    expect(entries).toHaveLength(80);
    expect(entries[0].method).toBe('POST');
    for (const entry of entries) {
      expect(entry.url).not.toContain('secret');
      expect(entry.url).not.toContain('passwd');
      expect(entry.url).toContain('page=1');
      expect(entry.note ?? '').not.toContain('topsecret');
      expect(entry.note ?? '').not.toContain('JSESSIONID=abc');
    }
    setRequestLogEnabled(false);
    logRequest({ service: 'academic', method: 'GET', url: 'http://x', status: 200, ok: true, durationMs: 1 });
    expect(getRequestLogSnapshot()).toHaveLength(80);
  });

  it('redacts user-info, drops ALL non-allowlisted query segments (including valueless) and hash fragments', () => {
    expect(redactUrl('http://user:pass@10.0.0.1/eportal/index.jsp?wlanuserip=10.12.34.56&token=abc&vlan=12#frag')).toBe(
      'http://***@10.0.0.1/eportal/index.jsp',
    );
    expect(redactUrl('http://host/api?pwd=1&token=2&Cookie=3&session=4&access_token=5')).toBe('http://host/api');
    expect(redactUrl('http://host/path')).toBe('http://host/path');
    // Valueless non-allowlisted segments are dropped entirely, never kept raw.
    expect(redactUrl('http://host/path?rawsecret')).toBe('http://host/path');
    expect(redactUrl('http://host/path?rawsecret&page=1&displaypg=8')).toBe('http://host/path?page=1&displaypg=8');
    expect(redactUrl('http://host/path?rawsecret&method=login&token=abc')).toBe('http://host/path?method=login');
  });

  it('redacts search keywords, barcodes, checksums, portal IP/MAC and long numeric IDs in URLs AND notes', () => {
    const search = redactUrl(
      'http://lib.gdcmxy.edu.cn:8080/opac/openlink.php?title=%E6%B4%BB%E7%9D%80&doctype=ALL&displaypg=8&page=2&location=%E6%B8%85%E8%BF%9C',
    );
    expect(search).toBe(
      'http://lib.gdcmxy.edu.cn:8080/opac/openlink.php?doctype=ALL&displaypg=8&page=2',
    );
    expect(search).not.toContain('%E6%B4%BB%E7%9D%80');
    expect(search).not.toContain('title');
    expect(search).not.toContain('location');

    const renew = redactUrl(
      'http://lib.gdcmxy.edu.cn:8080/reader/renew.php?barcode=2024310205&checksum=abc123def456&sign=deadbeef',
    );
    expect(renew).toBe('http://lib.gdcmxy.edu.cn:8080/reader/renew.php');

    const portal = redactUrl(
      'http://10.200.1.2:8080/eportal/index.jsp?wlanuserip=10.12.34.56&usermac=AA-BB-CC-DD-EE-FF&wlanacname=BRAS-QY-01&method=login',
    );
    expect(portal).toBe('http://10.200.1.2:8080/eportal/index.jsp?method=login');
    expect(portal).not.toContain('10.12.34.56');
    expect(portal).not.toContain('AA-BB-CC-DD-EE-FF');

    // Long numeric IDs / barcodes / IPv4 / MAC in the path are redacted too.
    expect(redactUrl('http://lib.gdcmxy.edu.cn:8080/reader/2024310205/book')).toBe(
      'http://lib.gdcmxy.edu.cn:8080/reader/***/book',
    );
    expect(redactUrl('http://host/item/10.12.34.56/AA-BB-CC-DD-EE-FF')).toBe('http://host/item/***/***');

    const note = sanitizeLogText(
      'search title=活着 barcode=2024310205 checksum=abc123def4567890 ip 10.12.34.56 mac AA-BB-CC-DD-EE-FF url http://lib.gdcmxy.edu.cn:8080/opac/openlink.php?title=python&page=3',
    );
    expect(note).not.toContain('活着');
    expect(note).not.toContain('python');
    expect(note).not.toContain('2024310205');
    expect(note).not.toContain('abc123def4567890');
    expect(note).not.toContain('10.12.34.56');
    expect(note).not.toContain('AA-BB-CC-DD-EE-FF');
    expect(note).toContain('title=***');
    expect(note).toContain('barcode=***');
    expect(note).toContain('checksum=***');
    expect(note).toContain('page=3');
  });

  it('logs sanitized entries with redacted search/barcode URLs end-to-end', () => {
    setRequestLogEnabled(true);
    logRequest({
      service: 'library',
      method: 'GET',
      url: 'http://lib.gdcmxy.edu.cn:8080/reader/renew.php?barcode=2024310205&checksum=secret-checksum',
      status: 200,
      ok: true,
      durationMs: 5,
      note: 'keyword=活着 barcode=2024310205',
    });
    const [entry] = getRequestLogSnapshot();
    expect(entry.url).toBe('http://lib.gdcmxy.edu.cn:8080/reader/renew.php');
    expect(entry.note ?? '').not.toContain('活着');
    expect(entry.note ?? '').not.toContain('2024310205');
  });

  it('scrubs credentials and long account numbers from free-form notes', () => {
    const cleaned = sanitizeLogText('login failed password=hunter2 Authorization: Bearer abc.def.ghi user 2024310205');
    expect(cleaned).not.toContain('hunter2');
    expect(cleaned).not.toContain('abc.def.ghi');
    expect(cleaned).not.toContain('2024310205');
    expect(cleaned).toContain('password=***');
    expect(cleaned).toContain('Authorization=***');
    expect(cleaned).toContain('user 20***05');
  });

  it('redacts JSON password/token fields and multi-cookie header strings in notes', () => {
    const json = sanitizeLogText('{"user":"2024310205","password":"hunter2","token":"abc.def.ghi","ok":true}');
    expect(json).not.toContain('hunter2');
    expect(json).not.toContain('abc.def.ghi');
    expect(json).toContain('"password":"***"');
    expect(json).toContain('"token":"***"');
    expect(json).not.toContain('2024310205');

    const cookies = sanitizeLogText(
      'login Cookie: JSESSIONID=abc123; Path=/; HttpOnly and Set-Cookie: uid=2024310205; Path=/, sid=xyz987; Secure',
    );
    expect(cookies).not.toContain('JSESSIONID');
    expect(cookies).not.toContain('abc123');
    expect(cookies).not.toContain('xyz987');
    expect(cookies).not.toContain('Path=/');
    expect(cookies).not.toContain('2024310205');
    expect(cookies).toContain('Cookie=***');
  });
});

describe('credential helpers', () => {
  it('masks accounts for display and never echoes the raw value', () => {
    expect(maskAccount('2024310205')).toBe('202*****05');
    expect(maskAccount('13800138000')).toBe('138******00');
    expect(maskAccount('ab')).toBe('a*');
    expect(maskAccount('')).toBeNull();
    expect(maskAccount('2024310205')).not.toContain('2024310205');
  });

  it('produces stable, non-reversible identity fingerprints', () => {
    const a = identityFingerprint('2024310205');
    const b = identityFingerprint(' 2024310205 ');
    const c = identityFingerprint('2024310206');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.startsWith('id_')).toBe(true);
    expect(a).not.toContain('2024310205');
  });
});
