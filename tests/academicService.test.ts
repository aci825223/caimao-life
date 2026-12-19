import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }));
const fsMock = vi.hoisted(() => ({
  files: new Map<string, { exists: boolean; content?: string }>(),
  dirs: new Set<string>(),
  sharedAvailable: false,
}));

vi.mock('@react-native-async-storage/async-storage', async () => {
  const { createMemoryStorage } = await import('./mocks/asyncStorage');
  return { default: createMemoryStorage() };
});

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => secure.store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    secure.store.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    secure.store.delete(key);
  }),
  isAvailableAsync: vi.fn(async () => true),
}));

vi.mock('expo-file-system', () => {
  const joinUri = (parts: Array<{ uri?: string } | string>) =>
    parts.map((p) => (typeof p === 'string' ? p : (p?.uri ?? 'cache'))).join('/');
  class FakeFile {
    uri: string;
    exists = false;
    constructor(...parts: Array<{ uri?: string } | string>) {
      this.uri = joinUri(parts);
      this.exists = fsMock.files.has(this.uri);
    }
    delete() {
      this.exists = false;
      fsMock.files.delete(this.uri);
    }
    create() {
      this.exists = true;
      if (!fsMock.files.has(this.uri)) fsMock.files.set(this.uri, { exists: true });
    }
    async write(content: string) {
      this.exists = true;
      fsMock.files.set(this.uri, { exists: true, content });
    }
  }
  class FakeDirectory {
    uri: string;
    exists = false;
    constructor(...parts: Array<{ uri?: string } | string>) {
      this.uri = joinUri(parts);
      this.exists = fsMock.dirs.has(this.uri);
    }
    create() {
      this.exists = true;
      fsMock.dirs.add(this.uri);
    }
    list() {
      const prefix = `${this.uri}/`;
      return [...fsMock.files.keys()]
        .filter((uri) => uri.startsWith(prefix) && !uri.slice(prefix.length).includes('/'))
        .map((uri) => new FakeFile(uri));
    }
  }
  return {
    File: FakeFile,
    Directory: FakeDirectory,
    Paths: { cache: { uri: 'file:///cache' } },
  };
});

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => fsMock.sharedAvailable),
  shareAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn(async () => true),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import {
  buildClassroomQueryParams,
  cleanupWakeUpCsvExports,
  computeCurrentWeek,
  exportWakeUpCsv,
  getLocalTimetable,
  parseClassroomsHtml,
  parseGradesHtml,
  probe,
  resolveTimetableCurrentWeek,
  syncTimetable,
} from '@/services/academic';
import { bumpDomainEpoch, writeCache } from '@/storage/cache';
import { bindingFingerprint, saveCredentials } from '@/storage/credentials';
import { resetPreferencesInMemory, updatePreferences } from '@/storage/preferences';
import { buildDemoTimetable } from '@/services/demoData';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;

function makeHtmlResponse(status: number, body: string, url = '') {
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: new Headers(),
    text: async () => body,
  };
}

beforeEach(async () => {
  await memory.clear();
  secure.store.clear();
  fsMock.files.clear();
  fsMock.dirs.clear();
  fsMock.sharedAvailable = false;
  vi.mocked(Sharing.shareAsync).mockReset();
  vi.mocked(Clipboard.setStringAsync).mockClear();
  resetPreferencesInMemory();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('academic probe HTTP status handling', () => {
  it('treats HTTP 404 as unreachable (not reachable)', async () => {
    await updatePreferences({ demoMode: false });
    vi.stubGlobal('fetch', vi.fn(async (input: string) => makeHtmlResponse(404, 'Not Found', String(input))));
    const result = await probe('http://jw.gdcmxy.edu.cn/jwxtjs/');
    expect(result.reachable).toBe(false);
    expect(result.status).toBe(404);
    expect(result.message).toContain('404');
  });
});

describe('academic HTML parsers', () => {
  it('parses separate 学年 / 学期 columns into a normalized full term ID', () => {
    const html = `<table>
      <tr><th>课程名称</th><th>学分</th><th>成绩</th><th>学年</th><th>学期</th></tr>
      <tr><td>基础会计</td><td>4</td><td>91</td><td>2025-2026</td><td>第一学期</td></tr>
      <tr><td>大学英语</td><td>3</td><td>85</td><td>2025-2026</td><td>第2学期</td></tr>
    </table>`;
    const rows = parseGradesHtml(html, 'fallback-term');
    expect(rows.map((r) => r.term)).toEqual(['2025-2026-1', '2025-2026-2']);
    expect(rows[0]).toMatchObject({ courseName: '基础会计', credit: 4, score: 91 });
  });

  it('normalizes a combined 学年学期 column regardless of column order', () => {
    const html = `<table>
      <tr><th>成绩</th><th>学年学期</th><th>学分</th><th>课程名称</th></tr>
      <tr><td>88</td><td>2024-2025学年第一学期</td><td>2</td><td>管理学原理</td></tr>
      <tr><td>未评</td><td>2024-2025-2</td><td>6</td><td>岗位实习</td></tr>
    </table>`;
    const rows = parseGradesHtml(html, 'fallback-term');
    expect(rows.map((r) => r.term)).toEqual(['2024-2025-1', '2024-2025-2']);
    expect(rows[1].kz).toBe(1);
    expect(rows[1].score).toBeNull();
  });

  it('parses server building / capacity and never fabricates 50 or assumes free', () => {
    const html = `<table>
      <tr><th>教室</th><th>楼栋</th><th>状态</th><th>容量</th><th>课程</th></tr>
      <tr><td>实训楼B302</td><td>实训楼</td><td>已占用</td><td>可容纳 80 人</td><td>跨境电商实务</td></tr>
      <tr><td>教学楼A201</td><td>教学楼</td><td></td><td></td><td></td></tr>
      <tr><td>A305</td><td>教学楼A</td><td>空闲</td><td></td><td></td></tr>
    </table>`;
    const rooms = parseClassroomsHtml(html, {
      week: 3,
      weekday: 2,
      startPeriod: 3,
      endPeriod: 4,
      building: '全部',
    });
    expect(rooms).toHaveLength(3);
    expect(rooms[0]).toMatchObject({
      room: '实训楼B302',
      building: '实训楼',
      capacity: 80,
      occupied: true,
      courseName: '跨境电商实务',
    });
    // Unknown capacity / status stay unknown (never 50, never free-by-default).
    expect(rooms[1]).toMatchObject({ room: '教学楼A201', capacity: null, occupied: null });
    expect(rooms[1].capacity).not.toBe(50);
    expect(rooms[1].occupied).not.toBe(false);
    expect(rooms[2]).toMatchObject({ room: 'A305', building: '教学楼A', capacity: null, occupied: false });
  });

  it('matches negative occupancy phrases before positive substrings and never parses capacity from room numbers', () => {
    const html = `<table>
      <tr><th>教室</th><th>楼栋</th><th>状态</th><th>容量</th><th>课程</th></tr>
      <tr><td>教学楼A101</td><td>教学楼</td><td>不可用</td><td>容量未知</td><td></td></tr>
      <tr><td>教学楼A102</td><td>教学楼</td><td>可用</td><td>80</td><td></td></tr>
      <tr><td>教学楼A103</td><td>教学楼</td><td>未占用</td><td></td><td></td></tr>
      <tr><td>教学楼A104</td><td>教学楼</td><td>已占用</td><td>可容纳 60 人</td><td>基础会计</td></tr>
      <tr><td>教学楼A105</td><td>教学楼</td><td>有课</td><td>容量：90</td><td>管理学</td></tr>
      <tr><td>教学楼A106</td><td>教学楼</td><td>不可借</td><td></td><td></td></tr>
    </table>`;
    const rooms = parseClassroomsHtml(html, {
      week: 3,
      weekday: 2,
      startPeriod: 3,
      endPeriod: 4,
      building: '全部',
    });
    expect(rooms).toHaveLength(6);
    // 不可用 must NOT match 可用; A101 must not leak into capacity.
    expect(rooms[0]).toMatchObject({ room: '教学楼A101', occupied: true, capacity: null });
    expect(rooms[1]).toMatchObject({ room: '教学楼A102', occupied: false, capacity: 80 });
    expect(rooms[2]).toMatchObject({ room: '教学楼A103', occupied: false, capacity: null });
    expect(rooms[3]).toMatchObject({ room: '教学楼A104', occupied: true, capacity: 60 });
    expect(rooms[4]).toMatchObject({ room: '教学楼A105', occupied: true, capacity: 90 });
    expect(rooms[5]).toMatchObject({ room: '教学楼A106', occupied: true, capacity: null });
  });

  it('builds live classroom query params with week, weekday, periods and building', () => {
    const qs = buildClassroomQueryParams({
      week: 9,
      weekday: 4,
      startPeriod: 5,
      endPeriod: 6,
      building: '实训楼',
    });
    const params = new URLSearchParams(qs);
    expect(params.get('week')).toBe('9');
    expect(params.get('weekday')).toBe('4');
    expect(params.get('startPeriod')).toBe('5');
    expect(params.get('endPeriod')).toBe('6');
    expect(params.get('building')).toBe('实训楼');
  });
});

describe('dynamic teaching week computation', () => {
  it('recomputes currentWeek from termStart + now instead of freezing the sync-time value', async () => {
    const termStart = '2026-09-07';
    const nowEarly = new Date(2026, 10, 2, 12, 0, 0); // 2026-11-02
    const nowLater = new Date(2026, 10, 10, 12, 0, 0); // 2026-11-10
    const early = resolveTimetableCurrentWeek({ termStart, totalWeeks: 20 }, nowEarly);
    const later = resolveTimetableCurrentWeek({ termStart, totalWeeks: 20 }, nowLater);
    expect(early).toBe(computeCurrentWeek(termStart, 20, nowEarly));
    expect(later).toBe(computeCurrentWeek(termStart, 20, nowLater));
    expect(later).toBeGreaterThan(early);

    vi.useFakeTimers();
    vi.setSystemTime(nowEarly);
    await updatePreferences({ demoMode: false, academicBaseUrl: 'http://jw.gdcmxy.edu.cn/jwxtjs/' });
    await saveCredentials('academic', {
      username: '2024310205',
      password: 'pw',
      origin: 'http://jw.gdcmxy.edu.cn',
    });
    const owner = bindingFingerprint('http://jw.gdcmxy.edu.cn', '2024310205');
    await writeCache(
      'academic:timetable',
      {
        sessions: [],
        syncedAt: 1,
        term: '2025-2026 学年',
        termStart,
        currentWeek: 1, // stale value frozen at sync time
        totalWeeks: 20,
        source: 'live',
      },
      owner,
    );
    const cached = await getLocalTimetable();
    expect(cached?.currentWeek).toBe(early);
    expect(cached?.currentWeek).not.toBe(1);
  });
});

describe('academic session / in-flight race isolation', () => {
  it('discards an in-flight sync when the academic epoch changes mid-request', async () => {
    await updatePreferences({ demoMode: false, academicBaseUrl: 'http://jw.gdcmxy.edu.cn/jwxtjs/' });
    await saveCredentials('academic', {
      username: '2024310205',
      password: 'pw',
      origin: 'http://jw.gdcmxy.edu.cn',
    });
    const fetchMock = vi.fn(async (input: string) => {
      bumpDomainEpoch('academic');
      return makeHtmlResponse(200, '<html>login page</html>', String(input));
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(syncTimetable()).rejects.toMatchObject({ name: 'StaleSessionError' });
    expect(await getLocalTimetable()).toBeNull();
  });

  it('refuses to use stored credentials when the configured base URL origin changed', async () => {
    await updatePreferences({ demoMode: false, academicBaseUrl: 'http://new.example.com/jwxtjs/' });
    await saveCredentials('academic', {
      username: '2024310205',
      password: 'pw',
      origin: 'http://jw.gdcmxy.edu.cn',
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(syncTimetable()).rejects.toThrow(/不匹配/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks cross-origin redirects during academic login and never follows them with credentials', async () => {
    await updatePreferences({ demoMode: false, academicBaseUrl: 'http://jw.example.edu/jwxtjs/' });
    await saveCredentials('academic', {
      username: '2024310205',
      password: 'pw',
      origin: 'http://jw.example.edu',
    });
    const calledUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        calledUrls.push(url);
        expect(init?.credentials).toBe('omit');
        expect(init?.redirect).toBe('manual');
        return {
          status: 302,
          ok: false,
          url,
          headers: new Headers({ location: 'http://evil.example.com/steal', 'set-cookie': 'A=1; Path=/' }),
          text: async () => '',
        };
      }),
    );
    await expect(syncTimetable()).rejects.toThrow(/跨站重定向/);
    expect(calledUrls.every((u) => !u.includes('evil.example.com'))).toBe(true);
  });
});

describe('WakeUp CSV export never auto-copies on share failure', () => {
  it('writes the CSV file, reports shared=false and does not touch the clipboard', async () => {
    await updatePreferences({ demoMode: true });
    const snapshot = buildDemoTimetable(new Date(2026, 11, 18, 9, 5));
    await writeCache('academic:timetable', snapshot, 'demo');

    const result = await exportWakeUpCsv({ now: new Date(2026, 11, 18, 9, 5) });
    expect(result.shared).toBe(false);
    expect(result.filename).toBe('caimao-wakeup-timetable-20261218-0905.csv');
    expect(result.message).toMatch(/复制 CSV 文本/);
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    const file = fsMock.files.get(result.uri ?? '');
    expect(file?.content?.startsWith('\uFEFF课程名称,星期,开始节数,结束节数,老师,地点,周数\r\n')).toBe(true);

    // Share failure also doesn't fall back to clipboard automatically.
    fsMock.sharedAvailable = true;
    vi.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('share cancelled'));
    const failed = await exportWakeUpCsv({ now: new Date(2026, 11, 18, 9, 6) });
    expect(failed.shared).toBe(false);
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();

    cleanupWakeUpCsvExports();
    expect(fsMock.files.size).toBe(0);
  });

  it('writes exports into the dedicated caimao-exports directory and cleans stale files on disk', async () => {
    await updatePreferences({ demoMode: true });
    const snapshot = buildDemoTimetable(new Date(2026, 11, 18, 9, 5));
    await writeCache('academic:timetable', snapshot, 'demo');
    const result = await exportWakeUpCsv({ now: new Date(2026, 11, 18, 9, 5) });
    expect(result.uri).toContain('/caimao-exports/');
    expect(result.uri).toBe('file:///cache/caimao-exports/caimao-wakeup-timetable-20261218-0905.csv');

    // Simulate a stale export from a previous app session not tracked in memory.
    fsMock.files.set('file:///cache/caimao-exports/stale-from-old-session.csv', {
      exists: true,
      content: 'old',
    });
    cleanupWakeUpCsvExports();
    const remaining = [...fsMock.files.keys()].filter((uri) => uri.includes('caimao-exports'));
    expect(remaining).toEqual([]);
  });
});
