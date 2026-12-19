import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createMemoryStorage } = await import('./mocks/asyncStorage');
  return { default: createMemoryStorage() };
});

import { CrossOriginRedirectError, loggedFetch, loggedFetchSameOrigin } from '@/services/http';
import {
  StaleSessionError,
  assertDomainEpoch,
  bumpAllDomainEpochs,
  bumpDomainEpoch,
  getDomainEpoch,
} from '@/storage/cache';
import {
  clearRequestLogs,
  getRequestLogSnapshot,
  setRequestLogEnabled,
} from '@/storage/requestLog';
import { computeSummary, describeGrade } from '@/utils/gradesSummary';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loggedFetch timeout & no-store (P1-05 / P1-06)', () => {
  it('sends cache: no-store + Cache-Control/Pragma headers and buffers the body', async () => {
    let captured: RequestInit | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        captured = init;
        return {
          status: 200,
          ok: true,
          url: String(input),
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => '{"result":"success"}',
        };
      }),
    );
    const response = await loggedFetch('http://example.edu/api?page=1&token=abc', {
      service: 'electricity',
      method: 'POST',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache, no-store' },
      body: '{}',
      timeoutMs: 500,
    });
    expect(captured?.cache).toBe('no-store');
    expect(captured?.credentials).toBe('omit');
    const headers = captured?.headers as Headers;
    expect(headers.get('Cache-Control')).toBe('no-cache, no-store');
    expect(headers.get('Pragma')).toBe('no-cache');
    expect(captured?.signal).toBeTruthy();
    expect(response.ok).toBe(true);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"result":"success"}');
    expect(await response.json<{ result: string }>()).toEqual({ result: 'success' });
  });

  it('keeps the AbortController timeout armed through response.text() body read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => ({
        status: 200,
        ok: true,
        url: String(input),
        headers: new Headers(),
        text: () =>
          new Promise<string>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('body read aborted')));
          }),
      })),
    );
    await expect(
      loggedFetch('http://example.edu/slow-body', { service: 'library', timeoutMs: 20 }),
    ).rejects.toThrow(/body read aborted/);
  });

  it('logs only structured safe error categories instead of raw exception messages', async () => {
    setRequestLogEnabled(true);
    clearRequestLogs();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new Error('raw secret password=hunter2 https://evil.example.com/x?token=abc');
        }),
      );
      await expect(
        loggedFetch('http://example.edu/api?token=abc', { service: 'electricity', note: 'sync' }),
      ).rejects.toThrow(/raw secret/);
      const [entry] = getRequestLogSnapshot();
      expect(entry.note).toBe('sync: network');
      expect(entry.note).not.toContain('raw secret');
      expect(entry.note).not.toContain('hunter2');
      expect(entry.url).toBe('http://example.edu/api');
    } finally {
      setRequestLogEnabled(false);
    }
  });
});

describe('same-origin manual redirect hardening (P0-03)', () => {
  it('follows same-origin 302 login redirect manually with GET, dropping the credential body', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });
        if (calls.length === 1) {
          return {
            status: 302,
            ok: false,
            url,
            headers: new Headers({ location: '/jwxtjs/home.aspx', 'set-cookie': 'A=1; Path=/' }),
            text: async () => '',
          };
        }
        return {
          status: 200,
          ok: true,
          url,
          headers: new Headers(),
          text: async () => '<html>ok</html>',
        };
      }),
    );
    const seenHops: number[] = [];
    const response = await loggedFetchSameOrigin(
      'http://jw.example.edu/jwxtjs/login.aspx',
      {
        service: 'academic',
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: 'A=1' },
        body: 'username=u&password=secretpw',
        redirect: 'manual',
      },
      'http://jw.example.edu',
      { onResponse: (r) => seenHops.push(r.status) },
    );
    expect(response.status).toBe(200);
    expect(seenHops).toEqual([302, 200]);
    expect(calls).toHaveLength(2);
    expect(calls[0].init?.method).toBe('POST');
    expect(calls[0].init?.redirect).toBe('manual');
    expect(calls[0].init?.credentials).toBe('omit');
    expect(calls[1].url).toBe('http://jw.example.edu/jwxtjs/home.aspx');
    expect(calls[1].init?.method).toBe('GET');
    expect(calls[1].init?.body).toBeUndefined();
    expect((calls[1].init?.headers as Headers).get('Content-Type')).toBeNull();
    expect(String(calls[1].init?.body ?? '')).not.toContain('secretpw');
  });

  it('blocks cross-origin redirects before following or absorbing cookies', async () => {
    const hookCalled: boolean[] = [];
    const fetchMock = vi.fn(async (input: string) => ({
      status: 302,
      ok: false,
      url: String(input),
      headers: new Headers({ location: 'http://evil.example.com/steal', 'set-cookie': 'LEAK=1; Path=/' }),
      text: async () => '',
    }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      loggedFetchSameOrigin(
        'http://jw.example.edu/jwxtjs/login.aspx',
        { service: 'academic', method: 'POST', body: 'password=secret' },
        'http://jw.example.edu',
        { onResponse: () => hookCalled.push(true) },
      ),
    ).rejects.toBeInstanceOf(CrossOriginRedirectError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('evil.example.com');
    expect(hookCalled).toEqual([]);
  });

  it('never replays a POST credential body on 307/308 redirects', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return {
          status: 307,
          ok: false,
          url: String(input),
          headers: new Headers({ location: 'http://jw.example.edu/other.aspx' }),
          text: async () => '',
        };
      }),
    );
    const response = await loggedFetchSameOrigin(
      'http://jw.example.edu/jwxtjs/login.aspx',
      { service: 'academic', method: 'POST', body: 'password=secret' },
      'http://jw.example.edu',
    );
    expect(response.status).toBe(307);
    expect(calls).toHaveLength(1);
  });
});

describe('domain session epochs (P1-04)', () => {
  it('invalidates in-flight requests when a domain epoch is bumped', () => {
    const academic = getDomainEpoch('academic');
    const library = getDomainEpoch('library');
    expect(() => assertDomainEpoch('academic', academic)).not.toThrow();
    bumpDomainEpoch('academic');
    expect(getDomainEpoch('academic')).toBe(academic + 1);
    expect(getDomainEpoch('library')).toBe(library);
    expect(() => assertDomainEpoch('academic', academic)).toThrow(StaleSessionError);

    const campus = getDomainEpoch('campusnet');
    bumpAllDomainEpochs();
    expect(() => assertDomainEpoch('campusnet', campus)).toThrow(StaleSessionError);
    expect(() => assertDomainEpoch('library', library)).toThrow(StaleSessionError);
  });
});

describe('GPA display ceiling aligns with parsed scale (P2-06)', () => {
  it('uses 4.0 by default and switches to 5.0 when parsed grade points exceed 4.0', () => {
    const four = computeSummary([
      { term: '2025-2026-1', courseName: '课程A', credit: 3, score: 92, gradePoint: 4.0 },
    ]);
    expect(four.gpaScale).toBe(4);
    const five = computeSummary([
      { term: '2025-2026-1', courseName: '课程A', credit: 3, score: 92, gradePoint: 4.8 },
      { term: '2025-2026-1', courseName: '课程B', credit: 1, score: 80, gradePoint: 3.5 },
    ]);
    expect(five.gpaScale).toBe(5);
    expect(five.gpa).toBeCloseTo((4.8 * 3 + 3.5) / 4, 2);
    expect(describeGrade({ term: '2025-2026-1', courseName: '课程A', credit: 3, score: 92, gradePoint: 4.8 }).gradePointText).toBe('4.8');
  });
});
