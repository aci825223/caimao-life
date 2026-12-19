import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }));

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

vi.mock('expo-file-system', () => ({
  File: class FakeFile {
    uri = 'file:///cache/fake.csv';
    exists = false;
    delete() {}
    create() {}
    async write() {}
  },
  Directory: class FakeDir {
    uri = 'file:///cache/caimao-exports';
    exists = false;
    create() {}
    list() {
      return [];
    }
  },
  Paths: { cache: { uri: 'file:///cache' } },
}));

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => false),
  shareAsync: vi.fn(async () => undefined),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AcademicError,
  completeAcademicSsoSync,
  getLocalGrades,
  getLocalQuality,
  getLocalTimetable,
  syncGrades,
  syncTimetable,
} from '@/services/academic';
import { getCredentialSummary, loadCredentials } from '@/storage/credentials';
import { getPreferences, resetPreferencesInMemory } from '@/storage/preferences';
import {
  buildLianyiCasLoginUrl,
  buildLianyiClassroomBorrowUrl,
  buildLianyiCsrf,
  buildLianyiWebViewBridgeScript,
  buildQualityItemsFromGrades,
  decodeDisplayName,
  formatLianyiWebViewError,
  getLianyiAcademicOrigin,
  isAllowedLianyiWebViewUrl,
  isLianyiBaseUrl,
  LIANYI_ACADEMIC_ORIGIN,
  LIANYI_DEFAULT_BASE_URL,
  md5Hex,
  parseLianyiBridgeMessage,
  parseLianyiClassroomsPayload,
  parseLianyiGradesPayload,
  parseLianyiQualityPayload,
  parseLianyiTimetablePayload,
  parseLianyiWeekday,
  resolveLianyiAcademicBaseUrl,
} from '@/utils/lianyiProtocol';
import type { MemoryStorage } from './mocks/asyncStorage';

const memory = AsyncStorage as unknown as MemoryStorage;

beforeEach(async () => {
  await memory.clear();
  secure.store.clear();
  resetPreferencesInMemory();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LianYi MD5 & CSRF token', () => {
  it('matches RFC 1321 MD5 test vectors', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('1797612081lyedu')).toBe('4978bb318e08212840ff0c847b193845');
  });

  it('builds _t and csrfToken using lyedu salt', () => {
    const { timestamp, csrfToken } = buildLianyiCsrf(1797612081999);
    expect(timestamp).toBe(1797612081);
    expect(csrfToken).toBe('4978bb318e08212840ff0c847b193845');
  });
});

describe('LianYi URL detection & CAS SSO routing', () => {
  it('distinguishes LianYi SPA URL from legacy ASP.NET jwxtjs URL', () => {
    expect(isLianyiBaseUrl(LIANYI_DEFAULT_BASE_URL)).toBe(true);
    expect(isLianyiBaseUrl('https://jwxt.gdcmxy.edu.cn:1004')).toBe(true);
    expect(isLianyiBaseUrl('http://jw.gdcmxy.edu.cn/jwxtjs/')).toBe(false);
  });

  it('builds the official CAS login redirect URL targeting student index', () => {
    const url = buildLianyiCasLoginUrl('https://jwxt.gdcmxy.edu.cn:1004/');
    expect(url).toBe(
      'https://jwxt.gdcmxy.edu.cn:1004/api/cas/login?pattern=teacher-login&returnUrl=https%3A%2F%2Fjwxt.gdcmxy.edu.cn%3A1004%2F%23%2Fjwxt%2Fjs%2Fstudent%2Findex',
    );
  });

  it('guards the injected WebView bridge strictly to the target academic origin', () => {
    const script = buildLianyiWebViewBridgeScript('https://jwxt.gdcmxy.edu.cn:1004/');
    expect(script).toContain('"https://jwxt.gdcmxy.edu.cn:1004"');
    expect(script).toContain('SSO_SYNC_COMPLETE');
    expect(script).toContain('studentCourseSchedule');
  });
});

describe('LianYi WebView source, navigation & error defenses', () => {
  it('allows only official school HTTPS origins/ports plus about:blank', () => {
    expect(isAllowedLianyiWebViewUrl('https://jwxt.gdcmxy.edu.cn:1004/#/jwxt/js/student/index')).toBe(true);
    expect(isAllowedLianyiWebViewUrl('https://sso.gdcmxy.edu.cn/cas/login?service=x')).toBe(true);
    expect(isAllowedLianyiWebViewUrl('https://sso.gdcmxy.edu.cn:443/cas/login')).toBe(true);
    expect(isAllowedLianyiWebViewUrl('https://i.gdcmxy.edu.cn:8443/verify')).toBe(true);
    expect(isAllowedLianyiWebViewUrl('https://i.gdcmxy.edu.cn/secondary')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('about:blank')).toBe(true);

    expect(isAllowedLianyiWebViewUrl('http://jwxt.gdcmxy.edu.cn:1004/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('http://sso.gdcmxy.edu.cn/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://jwxt.gdcmxy.edu.cn/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://jwxt.gdcmxy.edu.cn:443/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://jwxt.gdcmxy.edu.cn:1005/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://sso.gdcmxy.edu.cn:1004/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://sso.gdcmxy.edu.cn:8443/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://auth.gdcmxy.edu.cn:8080/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://evil.example/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://jwxt.gdcmxy.edu.cn.evil.example:1004/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://evil.gdcmxy.edu.cn/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('https://user:pass@sso.gdcmxy.edu.cn/')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('data:text/html,hi')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('about:srcdoc')).toBe(false);
    expect(isAllowedLianyiWebViewUrl('')).toBe(false);
    expect(isAllowedLianyiWebViewUrl(undefined)).toBe(false);
  });

  it('pins academic base URLs, navigation builders, and bridge scripts to the fixed academic origin', () => {
    expect(resolveLianyiAcademicBaseUrl('https://jwxt.gdcmxy.edu.cn:1004/')).toBe(
      'https://jwxt.gdcmxy.edu.cn:1004/',
    );
    expect(resolveLianyiAcademicBaseUrl('https://jwxt.gdcmxy.edu.cn:1004')).toBe(
      'https://jwxt.gdcmxy.edu.cn:1004/',
    );
    expect(resolveLianyiAcademicBaseUrl('jwxt.gdcmxy.edu.cn:1004/')).toBe(
      'https://jwxt.gdcmxy.edu.cn:1004/',
    );
    expect(resolveLianyiAcademicBaseUrl('https://evil.example/')).toBeNull();
    expect(resolveLianyiAcademicBaseUrl('http://jwxt.gdcmxy.edu.cn:1004/')).toBeNull();
    expect(resolveLianyiAcademicBaseUrl('https://jwxt.gdcmxy.edu.cn/')).toBeNull();
    expect(resolveLianyiAcademicBaseUrl('https://jwxt.gdcmxy.edu.cn:1005/')).toBeNull();
    expect(resolveLianyiAcademicBaseUrl('https://sso.gdcmxy.edu.cn/')).toBeNull();
    expect(resolveLianyiAcademicBaseUrl('')).toBeNull();

    expect(getLianyiAcademicOrigin('https://jwxt.gdcmxy.edu.cn:1004/#/x')).toBe(LIANYI_ACADEMIC_ORIGIN);
    expect(getLianyiAcademicOrigin('https://sso.gdcmxy.edu.cn/')).toBeNull();
    expect(getLianyiAcademicOrigin('http://jwxt.gdcmxy.edu.cn:1004/')).toBeNull();
    expect(getLianyiAcademicOrigin('about:blank')).toBeNull();

    const classroomUrl = buildLianyiClassroomBorrowUrl('https://evil.example/');
    expect(classroomUrl).toBe(
      `${LIANYI_ACADEMIC_ORIGIN}/#/jwxt/js/student/childServiceQuery/teachingSiteApply_update`,
    );
    expect(isAllowedLianyiWebViewUrl(classroomUrl)).toBe(true);
    const loginUrl = buildLianyiCasLoginUrl('https://evil.example/');
    expect(loginUrl.startsWith(`${LIANYI_ACADEMIC_ORIGIN}/api/cas/login?`)).toBe(true);
    expect(loginUrl).not.toContain('evil.example');

    const script = buildLianyiWebViewBridgeScript('https://evil.example/');
    expect(script).toContain(JSON.stringify(LIANYI_ACADEMIC_ORIGIN));
    expect(script).not.toContain('evil.example');
    expect(script).toContain("type: 'SSO_SYNC_PROGRESS', origin: window.location.origin");
    expect(script).toContain("type: 'SSO_SYNC_ERROR', origin: window.location.origin");
  });

  it('accepts bridge messages only when nativeEvent.url and reported origin match the fixed academic origin', () => {
    const eventUrl = 'https://jwxt.gdcmxy.edu.cn:1004/#/jwxt/js/student/index';
    const completePayload = {
      type: 'SSO_SYNC_COMPLETE',
      origin: LIANYI_ACADEMIC_ORIGIN,
      user: { userName: '2024310205', name: '林同学' },
      cookie: 'JSESSIONID=ok',
      grades: { data: [] },
    };
    const complete = JSON.stringify(completePayload);
    const parsed = parseLianyiBridgeMessage(complete, eventUrl);
    expect(parsed).toMatchObject({
      type: 'SSO_SYNC_COMPLETE',
      origin: LIANYI_ACADEMIC_ORIGIN,
      user: { userName: '2024310205', name: '林同学' },
      cookie: 'JSESSIONID=ok',
    });

    // Self-reported origin cannot make an untrusted page's message acceptable.
    expect(parseLianyiBridgeMessage(complete, 'https://evil.example/')).toBeNull();
    expect(parseLianyiBridgeMessage(complete, 'https://sso.gdcmxy.edu.cn/cas/login')).toBeNull();
    expect(parseLianyiBridgeMessage(complete, 'http://jwxt.gdcmxy.edu.cn:1004/')).toBeNull();
    expect(parseLianyiBridgeMessage(complete, 'https://jwxt.gdcmxy.edu.cn/')).toBeNull();
    expect(parseLianyiBridgeMessage(complete, 'https://jwxt.gdcmxy.edu.cn:1004.evil.example/')).toBeNull();
    expect(parseLianyiBridgeMessage(complete, 'about:blank')).toBeNull();
    expect(parseLianyiBridgeMessage(complete, undefined)).toBeNull();

    // Reported origin must also match when present, and is required for user/completion messages.
    expect(
      parseLianyiBridgeMessage(
        JSON.stringify({ ...completePayload, origin: 'https://evil.example' }),
        eventUrl,
      ),
    ).toBeNull();
    expect(
      parseLianyiBridgeMessage(JSON.stringify({ ...completePayload, origin: 123 }), eventUrl),
    ).toBeNull();
    const { origin: _omittedOrigin, ...withoutOrigin } = completePayload;
    expect(parseLianyiBridgeMessage(JSON.stringify(withoutOrigin), eventUrl)).toBeNull();
    expect(
      parseLianyiBridgeMessage(JSON.stringify({ type: 'SSO_DETECTED_USER', userName: 'x' }), eventUrl),
    ).toBeNull();
  });

  it('keeps bridge progress/error messages compatible (with or without reported origin)', () => {
    const eventUrl = 'https://jwxt.gdcmxy.edu.cn:1004/#/jwxt/js/student/index';
    const progressOld = JSON.stringify({
      type: 'SSO_SYNC_PROGRESS',
      step: 'timetable',
      message: '正在同步当前学期课表…',
    });
    expect(parseLianyiBridgeMessage(progressOld, eventUrl)).toMatchObject({
      type: 'SSO_SYNC_PROGRESS',
      step: 'timetable',
      message: '正在同步当前学期课表…',
    });
    const progressNew = JSON.stringify({
      type: 'SSO_SYNC_PROGRESS',
      origin: LIANYI_ACADEMIC_ORIGIN,
      step: 'grades',
      message: '正在同步课程成绩与学分…',
    });
    expect(parseLianyiBridgeMessage(progressNew, eventUrl)?.origin).toBe(LIANYI_ACADEMIC_ORIGIN);
    const errorOld = JSON.stringify({
      type: 'SSO_SYNC_ERROR',
      message: '未检测到登录会话，请先完成登录再同步',
    });
    expect(parseLianyiBridgeMessage(errorOld, eventUrl)?.message).toBe(
      '未检测到登录会话，请先完成登录再同步',
    );
    const errorNew = JSON.stringify({
      type: 'SSO_SYNC_ERROR',
      origin: LIANYI_ACADEMIC_ORIGIN,
      message: '同步失败',
    });
    expect(parseLianyiBridgeMessage(errorNew, eventUrl)?.message).toBe('同步失败');

    // Wrong/malformed origins and untrusted pages are still rejected for progress/error.
    expect(parseLianyiBridgeMessage(progressNew, 'https://evil.example/')).toBeNull();
    expect(parseLianyiBridgeMessage(errorNew, 'https://sso.gdcmxy.edu.cn/')).toBeNull();
    expect(
      parseLianyiBridgeMessage(
        JSON.stringify({ type: 'SSO_SYNC_PROGRESS', origin: 'https://evil.example', message: 'x' }),
        eventUrl,
      ),
    ).toBeNull();
    expect(
      parseLianyiBridgeMessage(
        JSON.stringify({ type: 'SSO_SYNC_ERROR', origin: 123, message: 'x' }),
        eventUrl,
      ),
    ).toBeNull();
    expect(
      parseLianyiBridgeMessage(
        JSON.stringify({ type: 'SSO_SYNC_ERROR', origin: '', message: 'x' }),
        eventUrl,
      ),
    ).toBeNull();
    expect(
      parseLianyiBridgeMessage(
        JSON.stringify({ type: 'SSO_SYNC_PROGRESS', message: { bad: true } }),
        eventUrl,
      ),
    ).toBeNull();
  });

  it('ignores malformed bridge payloads without throwing', () => {
    const eventUrl = 'https://jwxt.gdcmxy.edu.cn:1004/';
    const malformed = [
      '',
      '{',
      'null',
      '[]',
      '"text"',
      '42',
      '{}',
      JSON.stringify({ type: 'UNKNOWN', origin: LIANYI_ACADEMIC_ORIGIN }),
      JSON.stringify({ type: 'SSO_DETECTED_USER', origin: LIANYI_ACADEMIC_ORIGIN }),
      JSON.stringify({
        type: 'SSO_DETECTED_USER',
        origin: LIANYI_ACADEMIC_ORIGIN,
        userName: { x: 1 },
        displayName: ['bad'],
      }),
    ];
    for (const raw of malformed) {
      expect(() => parseLianyiBridgeMessage(raw, eventUrl)).not.toThrow();
      expect(parseLianyiBridgeMessage(raw, eventUrl)).toBeNull();
    }
    expect(() => parseLianyiBridgeMessage(undefined, eventUrl)).not.toThrow();
    expect(parseLianyiBridgeMessage(undefined, eventUrl)).toBeNull();
    expect(() => parseLianyiBridgeMessage('{}', undefined)).not.toThrow();
    expect(parseLianyiBridgeMessage('{}', undefined)).toBeNull();

    const malformedComplete = JSON.stringify({
      type: 'SSO_SYNC_COMPLETE',
      origin: LIANYI_ACADEMIC_ORIGIN,
      user: 'not-an-object',
      cookie: 123,
      timetable: 'bad',
    });
    const parsed = parseLianyiBridgeMessage(malformedComplete, eventUrl);
    expect(parsed?.type).toBe('SSO_SYNC_COMPLETE');
    expect(parsed?.user).toBeUndefined();
    expect(parsed?.cookie).toBeUndefined();
    expect(
      parseLianyiBridgeMessage(
        JSON.stringify({ type: 'SSO_SYNC_ERROR', origin: LIANYI_ACADEMIC_ORIGIN, message: { x: 1 } }),
        eventUrl,
      )?.message,
    ).toBe('同步教务数据失败，请点击右上角重试');
  });

  it('translates ERR_PROXY_CONNECTION_FAILED into concise actionable Chinese', () => {
    const message = formatLianyiWebViewError('net::ERR_PROXY_CONNECTION_FAILED');
    expect(message).toContain('代理');
    expect(message).toMatch(/关闭|检查/);
    expect(message).toMatch(/VPN|代理/);
    expect(message).not.toContain('ERR_PROXY_CONNECTION_FAILED');
    expect(formatLianyiWebViewError('ERR_PROXY_CONNECTION_FAILED')).toBe(message);
    expect(formatLianyiWebViewError('')).toContain('检查网络');
    expect(formatLianyiWebViewError(undefined)).toContain('检查网络');
    expect(formatLianyiWebViewError('net::ERR_NAME_NOT_RESOLVED')).not.toContain('ERR_NAME_NOT_RESOLVED');
    expect(formatLianyiWebViewError('some custom load failure')).toBe('some custom load failure');
  });
});

describe('LianYi JSON payload parsers', () => {
  it('maps LianYi Java Calendar weekday codes (2=Mon..7=Sat, 1=Sun)', () => {
    expect(parseLianyiWeekday('2')).toBe(1);
    expect(parseLianyiWeekday('6')).toBe(5);
    expect(parseLianyiWeekday('7')).toBe(6);
    expect(parseLianyiWeekday('1')).toBe(7);
    expect(parseLianyiWeekday('9', '星期三')).toBe(3);
  });

  it('parses and merges studentCourseSchedule cells cleanly', () => {
    const payload = {
      code: 200,
      data: [
        {
          time: { timeCode: '01', timeName: '1-2节', sort: 1 },
          week: { weekCode: '2', weekName: '星期一', sort: 1 },
          courseList: [
            {
              courseName: '财务会计实务',
              groupName: '实训A组',
              weeks: '1-16',
              timeName: '1-2节',
              classroomName: '清远实训楼305',
              teacherName: '陈敏',
              teachingClassName: '24会计1班',
            },
          ],
        },
        {
          time: { timeCode: '03', timeName: '3节', sort: 3 },
          week: { weekCode: '2', weekName: '星期一', sort: 1 },
          courseList: [
            {
              courseName: '财务会计实务',
              groupName: '实训A组',
              weeks: '1-16',
              timeName: '3节',
              classroomName: '清远实训楼305',
              teacherName: '陈敏',
            },
          ],
        },
      ],
    };
    const sessions = parseLianyiTimetablePayload(payload);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      name: '财务会计实务(实训A组)',
      teacher: '陈敏',
      room: '清远实训楼305',
      weekday: 1,
      startPeriod: 1,
      endPeriod: 3,
    });
    expect(sessions[0].weeks).toHaveLength(16);
  });

  it('parses studentQuery grades including numeric, level, and unevaluated rows', () => {
    const payload = {
      code: '200',
      data: {
        total: 3,
        rows: [
          {
            studentScoreSummaryId: 's1',
            semesterId: '2025-2026-1',
            courseName: '基础会计',
            courseCredit: '4.0',
            scoreType: '1',
            studentScoreFinalValue: '92',
            gradePoint: '4.2',
            courseTypeName: '专业核心课',
          },
          {
            studentScoreSummaryId: 's2',
            semesterId: '2025-2026-1',
            courseName: '形势与政策',
            courseCredit: 1,
            scoreType: '1',
            scoreValue: '良好',
            gradePoint: 3.5,
          },
          {
            studentScoreSummaryId: 's3',
            semesterId: '2025-2026-2',
            courseName: '岗位实习',
            courseCredit: 6,
            scoreType: '3',
            scoreValue: '缓考',
            gradePoint: null,
          },
        ],
      },
    };
    const rows = parseLianyiGradesPayload(payload, '2025-2026-2');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      courseName: '基础会计',
      credit: 4,
      score: 92,
      gradePoint: 4.2,
      examType: '正考',
      nature: '专业核心课',
      kz: 0,
    });
    expect(rows[1]).toMatchObject({
      courseName: '形势与政策',
      score: null,
      gradeText: '良好',
      kz: 0,
    });
    expect(rows[2]).toMatchObject({
      courseName: '岗位实习',
      score: null,
      kz: 1,
      examType: '缓考',
    });
  });

  it('decodes single- and double-URL-encoded Chinese names from LianYi cookies', () => {
    expect(decodeDisplayName('%E6%9E%97%E5%90%8C%E5%AD%A6')).toBe('林同学');
    expect(decodeDisplayName('%25E6%259E%2597%25E5%2590%258C%25E5%25AD%25A6')).toBe('林同学');
    expect(decodeDisplayName('林同学')).toBe('林同学');
  });

  it('produces unique row ids when regular and makeup exams share studentScoreSummaryId', () => {
    const rows = parseLianyiGradesPayload(
      {
        code: '200',
        data: {
          rows: [
            {
              studentScoreSummaryId: 'example-shared-id',
              semesterId: '2025-2026-1',
              courseName: '高等数学',
              courseCredit: 4,
              scoreType: '1',
              studentScoreFinalValue: '52',
              gradePoint: 0,
            },
            {
              studentScoreSummaryId: 'example-shared-id',
              semesterId: '2025-2026-1',
              courseName: '高等数学',
              courseCredit: 4,
              scoreType: '2',
              studentScoreFinalValue: '68',
              gradePoint: 1.8,
            },
          ],
        },
      },
      '2025-2026-1',
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].id).not.toBe(rows[1].id);
  });

  it('parses quality credit classifications, schoolwork situation modules, and classrooms JSON', () => {
    const schoolwork = parseLianyiQualityPayload({
      code: '200',
      data: [
        {
          schemeModuleName: '公共基础课',
          schemeClassifyName: '公共必修课',
          totalCredit: 40,
          schemeCourseApplyCredit: 32,
          completedCredit: 28,
        },
        {
          schemeModuleName: '合计',
          schemeClassifyName: '合计',
          totalCredit: 140,
          schemeCourseApplyCredit: 130,
          completedCredit: 106.5,
        },
      ],
    });
    expect(schoolwork).toEqual([
      {
        id: 'ly-q-1',
        category: '公共基础课',
        name: '公共必修课',
        required: 32,
        earned: 28,
        unit: '学分',
        note: '统计课程学分 40 · 最低要求 32 学分',
      },
    ]);

    const quality = parseLianyiQualityPayload({
      code: 200,
      data: [{ classifyName: '公共必修课', needCredit: 32, alreadyCredit: 28 }],
    });
    expect(quality).toEqual([
      {
        id: 'ly-q-1',
        category: '培养方案学分',
        name: '公共必修课',
        required: 32,
        earned: 28,
        unit: '学分',
        note: undefined,
      },
    ]);

    const rooms = parseLianyiClassroomsPayload(
      {
        code: 200,
        data: [{ classroomId: 'r1', classroomName: '实训楼202', teachBuildingName: '实训楼', seatNum: 64 }],
      },
      { week: 5, weekday: 2, startPeriod: 1, endPeriod: 2, building: '全部' },
    );
    expect(rooms).toEqual([
      { id: 'r1', building: '实训楼', room: '实训楼202', capacity: 64, occupied: false },
    ]);

    const derived = buildQualityItemsFromGrades([
      { id: '1', term: '2025-2026-1', courseName: 'A', credit: 3, score: 85, gradeText: null, gradePoint: 3.5, kz: 0, nature: '公共必修课' },
      { id: '2', term: '2025-2026-1', courseName: 'B', credit: 2, score: 52, gradeText: null, gradePoint: 0, kz: 0, nature: '公共必修课' },
      { id: '3', term: '2025-2026-1', courseName: 'C', credit: 2, score: 78, gradeText: null, gradePoint: 2.8, kz: 0, nature: '专业选修课' },
    ]);
    expect(derived).toHaveLength(2);
    expect(derived[0]).toMatchObject({ name: '公共必修课', required: 5, earned: 3 });
    expect(derived[1]).toMatchObject({ name: '专业选修课', required: 2, earned: 2 });
  });
});

describe('completeAcademicSsoSync & LianYi live session', () => {
  it('stores SSO session, switches to live mode, caches snapshots, and isolates on student switch', async () => {
    const res1 = await completeAcademicSsoSync({
      origin: 'https://jwxt.gdcmxy.edu.cn:1004',
      user: { userName: '2024310205', name: '林同学' },
      cookie: 'JSESSIONID=secret-session-1',
      semesterInfo: { code: 200, data: { semester: '2025-2026-2' } },
      weekInfo: { code: 200, data: { week: 8 } },
      timetable: {
        code: 200,
        data: [
          {
            time: { timeName: '1-2节', sort: 1 },
            week: { weekCode: '2', weekName: '星期一' },
            courseList: [
              { courseName: '财务管理', weeks: '1-16', timeName: '1-2节', classroomName: 'A301', teacherName: '王老师' },
            ],
          },
        ],
      },
      grades: {
        code: '200',
        data: {
          rows: [
            {
              studentScoreSummaryId: 'g1',
              semesterId: '2025-2026-1',
              courseName: '基础会计',
              courseCredit: 4,
              scoreType: '1',
              studentScoreFinalValue: '90',
              gradePoint: 4.0,
            },
          ],
        },
      },
      quality: {
        code: 200,
        data: [{ classifyName: '专业技能模块', needCredit: 20, alreadyCredit: 12 }],
      },
    });

    expect(res1).toMatchObject({
      username: '2024310205',
      displayName: '林同学',
      timetableCount: 1,
      gradesCount: 1,
      qualityCount: 1,
      switchedToLive: true,
    });
    expect(getPreferences().demoMode).toBe(false);
    expect(getPreferences().academicBaseUrl).toBe('https://jwxt.gdcmxy.edu.cn:1004/');

    // UI summary never leaks raw cookie or password.
    const summary = await getCredentialSummary('academic');
    expect(summary).toMatchObject({
      saved: true,
      authMode: 'sso',
      displayName: '林同学',
      hasSession: true,
      hasPassword: false,
    });
    expect(JSON.stringify(summary)).not.toContain('secret-session-1');

    const localTimetable = await getLocalTimetable();
    expect(localTimetable?.sessions[0]?.name).toBe('财务管理');
    expect(localTimetable?.currentWeek).toBe(8);
    expect((await getLocalGrades())?.rows[0]?.courseName).toBe('基础会计');
    expect((await getLocalQuality())?.items[0]?.name).toBe('专业技能模块');

    // Switching to another student via SSO wipes the previous student's grades & quality cache.
    await completeAcademicSsoSync({
      origin: 'https://jwxt.gdcmxy.edu.cn:1004',
      user: { userName: '2024999999', name: '陈同学' },
      cookie: '',
    });
    expect(await getLocalTimetable()).toBeNull();
    expect(await getLocalGrades()).toBeNull();
    expect(await getLocalQuality()).toBeNull();

    // HttpOnly-only session (no JS cookie) surfaces a clean session error prompting WebView refresh.
    await expect(syncTimetable()).rejects.toMatchObject({
      name: 'AcademicError',
      code: 'session',
    });
  });

  it('uses stored SSO cookie + csrfToken header for direct LianYi syncTimetable and syncGrades', async () => {
    await completeAcademicSsoSync({
      origin: 'https://jwxt.gdcmxy.edu.cn:1004',
      user: { userName: '2024310205', name: '林同学' },
      cookie: 'JSESSIONID=live-cookie-abc',
    });
    expect((await loadCredentials('academic'))?.sessionCookie).toBe('JSESSIONID=live-cookie-abc');

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('csrfToken')).toMatch(/^[a-f0-9]{32}$/);
      expect(headers.get('Cookie')).toBe('JSESSIONID=live-cookie-abc');
      if (input.includes('/api/baseInfo/semester/selectCurrentXnXq')) {
        return {
          status: 200,
          ok: true,
          url: input,
          headers: new Headers(),
          text: async () => JSON.stringify({ code: 200, data: { semester: '2025-2026-2' } }),
        };
      }
      if (input.includes('/api/arrange/studentServer/queryWeek')) {
        return {
          status: 200,
          ok: true,
          url: input,
          headers: new Headers(),
          text: async () => JSON.stringify({ code: 200, data: { week: 6 } }),
        };
      }
      if (input.includes('/studentCourseSchedule')) {
        return {
          status: 200,
          ok: true,
          url: input,
          headers: new Headers(),
          text: async () =>
            JSON.stringify({
              code: 200,
              data: [
                {
                  time: { timeName: '3-4节', sort: 3 },
                  week: { weekCode: '4', weekName: '星期三' },
                  courseList: [
                    { courseName: '税法实务', weeks: '1-16', timeName: '3-4节', classroomName: 'B204', teacherName: '李老师' },
                  ],
                },
              ],
            }),
        };
      }
      if (input.includes('/scorequerymanage/studentQuery')) {
        expect(headers.get('permission')).toBe('myScore:query');
        return {
          status: 200,
          ok: true,
          url: input,
          headers: new Headers(),
          text: async () =>
            JSON.stringify({
              code: '200',
              data: {
                rows: [
                  {
                    studentScoreSummaryId: 'row-1',
                    semesterId: '2025-2026-1',
                    courseName: '经济法基础',
                    courseCredit: 3,
                    scoreType: '1',
                    studentScoreFinalValue: '88',
                    gradePoint: 3.8,
                  },
                ],
              },
            }),
        };
      }
      throw new AcademicError(`unexpected url ${input}`, 'network');
    });
    vi.stubGlobal('fetch', fetchMock);

    const tt = await syncTimetable();
    expect(tt.sessions[0]).toMatchObject({ name: '税法实务', weekday: 3, startPeriod: 3, endPeriod: 4 });
    const gr = await syncGrades();
    expect(gr.rows[0]).toMatchObject({ courseName: '经济法基础', score: 88, credit: 3 });
  });
});
