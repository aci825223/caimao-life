import { parseCaptivePortalLocation, type ParsedPortal } from '@/utils/campusNetParser';
import { academicYearLabel, addDays, monthKey, startOfWeekMonday, toDateKey } from '@/utils/date';
import type { RawGradeRow } from '@/utils/gradesSummary';
import { parseWeeks, type CourseSession } from '@/utils/timetableLayout';
import type {
  ClassroomQuery,
  ClassroomResult,
  ClassroomRoom,
  ElectricityDay,
  ElectricitySnapshot,
  GradesSnapshot,
  LibraryBook,
  LibraryCopy,
  LibraryLoan,
  LibrarySearchResult,
  LoansSnapshot,
  QualitySnapshot,
  ShelfBook,
  ShelvesSnapshot,
  TimetableSnapshot,
} from './types';

/**
 * Rich, realistic demo dataset for 广东财贸职业技术学院 (财贸生活).
 * Dates are anchored relative to "now" so the demo always lands in teaching
 * week 14 with up-to-date relative due dates & 14-day electricity series.
 */

export const DEMO_CURRENT_WEEK = 14;
export const DEMO_TOTAL_WEEKS = 20;

/** Monday of week 1 such that today falls in week 14. */
export function demoTermStart(now: Date = new Date()): Date {
  return addDays(startOfWeekMonday(now), -(DEMO_CURRENT_WEEK - 1) * 7);
}

// ── Timetable ────────────────────────────────────────────────────────────────

const full = () => parseWeeks('1-16周');
const firstHalf = () => parseWeeks('1-8周');
const secondHalf = () => parseWeeks('9-16周');
const weeks1016 = () => parseWeeks('10-16周');
const weeks1216 = () => parseWeeks('12-16周');

const DEMO_SESSIONS: CourseSession[] = [
  // Monday
  {
    id: 'demo-01',
    name: '习近平新时代中国特色社会主义思想概论',
    teacher: '王海燕',
    room: '教学楼A201',
    weekday: 1,
    startPeriod: 1,
    endPeriod: 2,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 3,
    nature: '必修',
    courseCode: 'SZ202401',
  },
  {
    id: 'demo-02',
    name: '大学英语（三）',
    teacher: '陈静怡',
    room: '教学楼B305',
    weekday: 1,
    startPeriod: 3,
    endPeriod: 4,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 2,
    nature: '必修',
    courseCode: 'WY202403',
  },
  {
    id: 'demo-03',
    name: '基础会计',
    teacher: '周敏',
    room: '教学楼A405',
    weekday: 1,
    startPeriod: 5,
    endPeriod: 6,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 4,
    nature: '必修',
    courseCode: 'KJ202401',
  },
  {
    id: 'demo-04',
    name: '体育（羽毛球）',
    teacher: '黄志强',
    room: '体育馆',
    weekday: 1,
    startPeriod: 7,
    endPeriod: 8,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 1,
    nature: '必修',
    courseCode: 'TY202403',
  },
  // Tuesday
  {
    id: 'demo-05',
    name: '高等数学（经管类）',
    teacher: '陈志明',
    room: '教学楼A108',
    weekday: 2,
    startPeriod: 1,
    endPeriod: 2,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 3,
    nature: '必修',
    courseCode: 'SX202402',
  },
  {
    id: 'demo-06',
    name: '经济学基础',
    teacher: '苏婉清',
    room: '教学楼B202',
    weekday: 2,
    startPeriod: 3,
    endPeriod: 4,
    weeks: firstHalf(),
    rawWeeks: '1-8周',
    credit: 2,
    nature: '必修',
    courseCode: 'JJ202401',
  },
  {
    id: 'demo-07',
    name: '管理学原理',
    teacher: '苏婉清',
    room: '教学楼B203',
    weekday: 2,
    startPeriod: 5,
    endPeriod: 6,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 2,
    nature: '必修',
    courseCode: 'GL202401',
  },
  {
    id: 'demo-08',
    name: '跨境电商实务',
    teacher: '周敏',
    room: '实训楼B405',
    weekday: 2,
    startPeriod: 7,
    endPeriod: 8,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 2,
    nature: '选修',
    courseCode: 'DS202402',
  },
  // Partial collision with 管理学原理 at period 6 (weeks 12–16) → two-lane split.
  {
    id: 'demo-09',
    name: '商务礼仪',
    teacher: '陈静怡',
    room: '实训楼A302',
    weekday: 2,
    startPeriod: 6,
    endPeriod: 7,
    weeks: weeks1216(),
    rawWeeks: '12-16周',
    credit: 1,
    nature: '选修',
    courseCode: 'SW202401',
  },
  // Wednesday
  {
    id: 'demo-10',
    name: '计算机应用基础',
    teacher: '刘洋',
    room: '实训楼C401',
    weekday: 3,
    startPeriod: 1,
    endPeriod: 2,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 2,
    nature: '必修',
    courseCode: 'JS202401',
  },
  {
    id: 'demo-11',
    name: '市场营销实务',
    teacher: '苏婉清',
    room: '教学楼B202',
    weekday: 3,
    startPeriod: 3,
    endPeriod: 4,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 2,
    nature: '必修',
    courseCode: 'YX202401',
  },
  {
    id: 'demo-12',
    name: '岭南文化概论',
    teacher: '何嘉欣',
    room: '教学楼A305',
    weekday: 3,
    startPeriod: 5,
    endPeriod: 6,
    weeks: firstHalf(),
    rawWeeks: '1-8周',
    credit: 1,
    nature: '选修',
    courseCode: 'LN202401',
  },
  {
    id: 'demo-13',
    name: '大数据财务分析',
    teacher: '周敏',
    room: '实训楼B301',
    weekday: 3,
    startPeriod: 5,
    endPeriod: 6,
    weeks: secondHalf(),
    rawWeeks: '9-16周',
    credit: 3,
    nature: '必修',
    courseCode: 'CW202402',
  },
  // Thursday
  {
    id: 'demo-14',
    name: '基础会计',
    teacher: '周敏',
    room: '教学楼A405',
    weekday: 4,
    startPeriod: 1,
    endPeriod: 2,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 4,
    nature: '必修',
    courseCode: 'KJ202401',
  },
  {
    id: 'demo-15',
    name: '大学英语（三）',
    teacher: '陈静怡',
    room: '教学楼B305',
    weekday: 4,
    startPeriod: 3,
    endPeriod: 4,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 2,
    nature: '必修',
    courseCode: 'WY202403',
  },
  {
    id: 'demo-16',
    name: '会计综合实训',
    teacher: '周敏',
    room: '实训楼B302',
    weekday: 4,
    startPeriod: 5,
    endPeriod: 8,
    weeks: weeks1016(),
    rawWeeks: '10-16周',
    credit: 2,
    nature: '必修',
    courseCode: 'KJ202410',
  },
  // Friday
  {
    id: 'demo-17',
    name: '高等数学（经管类）',
    teacher: '陈志明',
    room: '教学楼A108',
    weekday: 5,
    startPeriod: 1,
    endPeriod: 2,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 3,
    nature: '必修',
    courseCode: 'SX202402',
  },
  {
    id: 'demo-18',
    name: '习近平新时代中国特色社会主义思想概论',
    teacher: '王海燕',
    room: '教学楼A201',
    weekday: 5,
    startPeriod: 3,
    endPeriod: 4,
    weeks: full(),
    rawWeeks: '1-16周',
    credit: 3,
    nature: '必修',
    courseCode: 'SZ202401',
  },
  {
    id: 'demo-19',
    name: '创新创业基础',
    teacher: '刘洋',
    room: '教学楼B105',
    weekday: 5,
    startPeriod: 5,
    endPeriod: 6,
    weeks: parseWeeks('1-16周(单)'),
    rawWeeks: '1-16周(单)',
    credit: 1,
    nature: '必修',
    courseCode: 'CX202401',
  },
  {
    id: 'demo-20',
    name: '艺术与审美',
    teacher: '何嘉欣',
    room: '教学楼A305',
    weekday: 5,
    startPeriod: 7,
    endPeriod: 8,
    weeks: secondHalf(),
    rawWeeks: '9-16周',
    credit: 1,
    nature: '选修',
    courseCode: 'YS202401',
  },
];

export function buildDemoTimetable(now: Date = new Date()): TimetableSnapshot {
  return {
    sessions: DEMO_SESSIONS.map((s) => ({ ...s, weeks: [...s.weeks] })),
    syncedAt: now.getTime(),
    term: academicYearLabel(now),
    termStart: toDateKey(demoTermStart(now)),
    currentWeek: DEMO_CURRENT_WEEK,
    totalWeeks: DEMO_TOTAL_WEEKS,
    source: 'demo',
  };
}

// ── Grades ───────────────────────────────────────────────────────────────────

type GradeSeed = [courseName: string, credit: number, score: number | null, extra?: Partial<RawGradeRow>];

const GRADE_SEEDS: Record<string, GradeSeed[]> = {
  '2024-2025-1': [
    ['思想道德与法治', 3, 91, { courseCode: 'SZ202301', nature: '必修', examType: '考试', hours: 48 }],
    ['大学英语（一）', 3, 84, { courseCode: 'WY202301', nature: '必修', examType: '考试', hours: 48 }],
    ['高等数学（一）', 3, 79, { courseCode: 'SX202301', nature: '必修', examType: '考试', hours: 48 }],
    ['基础会计', 4, 93, { courseCode: 'KJ202301', nature: '必修', examType: '考试', hours: 64 }],
    ['经济学基础', 3, 86, { courseCode: 'JJ202301', nature: '必修', examType: '考试', hours: 48 }],
    ['计算机应用基础', 2, 88, { courseCode: 'JS202301', nature: '必修', examType: '考查', hours: 32 }],
    ['体育（一）', 1, null, { gradeText: '优秀', courseCode: 'TY202301', nature: '必修', examType: '考查', hours: 32 }],
    ['军事理论', 2, 90, { courseCode: 'JS202302', nature: '必修', examType: '考查', hours: 36 }],
    ['大学生心理健康教育', 2, null, { gradeText: '合格', courseCode: 'XL202301', nature: '必修', examType: '考查', hours: 32 }],
  ],
  '2024-2025-2': [
    ['习近平新时代中国特色社会主义思想概论', 3, 92, { courseCode: 'SZ202401', nature: '必修', examType: '考试', hours: 48 }],
    ['大学英语（二）', 3, 87, { courseCode: 'WY202302', nature: '必修', examType: '考试', hours: 48 }],
    ['高等数学（二）', 3, 81, { courseCode: 'SX202302', nature: '必修', examType: '考试', hours: 48 }],
    ['经济法基础', 3, 56, { courseCode: 'JF202401', nature: '必修', examType: '考试', hours: 48 }],
    ['市场营销实务', 2, 85, { courseCode: 'YX202401', nature: '必修', examType: '考查', hours: 32 }],
    ['管理学原理', 3, 88, { courseCode: 'GL202401', nature: '必修', examType: '考试', hours: 48 }],
    ['体育（二）', 1, null, { gradeText: '良好', courseCode: 'TY202302', nature: '必修', examType: '考查', hours: 32 }],
    ['中华优秀传统文化', 1, null, { gradeText: '优秀', courseCode: 'WH202401', nature: '选修', examType: '考查', hours: 16 }],
    ['创新创业基础', 2, 89, { courseCode: 'CX202401', nature: '必修', examType: '考查', hours: 32 }],
  ],
  '2025-2026-1': [
    ['毛泽东思想和中国特色社会主义理论体系概论', 3, 90, { courseCode: 'SZ202501', nature: '必修', examType: '考试', hours: 48 }],
    ['大学英语（三）', 2, 86, { courseCode: 'WY202403', nature: '必修', examType: '考试', hours: 32 }],
    ['大数据财务分析', 3, 94, { courseCode: 'CW202402', nature: '必修', examType: '考试', hours: 48 }],
    ['财务会计', 4, 91, { courseCode: 'KJ202501', nature: '必修', examType: '考试', hours: 64 }],
    ['跨境电商实务', 2, 83, { courseCode: 'DS202402', nature: '选修', examType: '考查', hours: 32 }],
    ['商务礼仪', 1, null, { gradeText: '优秀', courseCode: 'SW202401', nature: '选修', examType: '考查', hours: 16 }],
    ['会计信息系统', 2, 87, { courseCode: 'KJ202502', nature: '必修', examType: '考试', hours: 32 }],
    ['体育（三）', 1, null, { gradeText: '良好', courseCode: 'TY202403', nature: '必修', examType: '考查', hours: 32 }],
    // kz !== 0 → un-evaluated: raw score exists upstream but is masked everywhere.
    ['岗位实习（一）', 6, 98, { courseCode: 'KJ202510', nature: '必修', examType: '考查', hours: 96, kz: 1 }],
    ['劳动教育', 1, null, { gradeText: '合格', courseCode: 'LD202501', nature: '必修', examType: '考查', hours: 16 }],
  ],
};

export function buildDemoGrades(now: Date = new Date()): GradesSnapshot {
  const rows: RawGradeRow[] = [];
  let seq = 0;
  for (const [term, seeds] of Object.entries(GRADE_SEEDS)) {
    seeds.forEach(([courseName, credit, score, extra], index) => {
      seq += 1;
      rows.push({
        id: `demo-grade-${seq}`,
        term,
        courseName,
        credit,
        score,
        kz: 0,
        ...extra,
        ...(extra?.kz === 1 ? { passed: undefined } : {}),
        courseCode: extra?.courseCode ?? `C${index}`,
      });
    });
  }
  return { rows, syncedAt: now.getTime(), source: 'demo' };
}

// ── Quality credits (十项全能 style) ──────────────────────────────────────────

export function buildDemoQuality(now: Date = new Date()): QualitySnapshot {
  return {
    syncedAt: now.getTime(),
    source: 'demo',
    items: [
      { id: 'q1', category: '思想品德', name: '思想政治素养与行为规范', required: 20, earned: 20, unit: '分', note: '主题班会、团日活动' },
      { id: 'q2', category: '学业发展', name: '学业成绩与专业竞赛', required: 25, earned: 23, unit: '分', note: '含技能证书加分' },
      { id: 'q3', category: '身心健康', name: '体育锻炼与心理健康', required: 15, earned: 15, unit: '分', note: '阳光长跑已达标' },
      { id: 'q4', category: '美育涵养', name: '艺术实践与审美体验', required: 10, earned: 7, unit: '分', note: '还需参加 1 次美育讲座' },
      { id: 'q5', category: '劳动教育', name: '劳动教育与实践', required: 15, earned: 15, unit: '分', note: '宿舍内务与校园劳动' },
      { id: 'q6', category: '志愿服务', name: '志愿服务与社会实践', required: 15, earned: 15, unit: '分', note: '累计志愿时长 32 小时' },
      { id: 'q7', category: '创新创业', name: '创新创业训练', required: 15, earned: 8, unit: '分', note: '创新创业基础课程已结课' },
      { id: 'q8', category: '技能竞赛', name: '职业技能竞赛', required: 15, earned: 12, unit: '分', note: '校级会计技能赛二等奖' },
    ],
  };
}

// ── Classrooms (live query only, never persisted) ────────────────────────────

export const DEMO_BUILDINGS = ['教学楼A', '教学楼B', '实训楼'] as const;

const DEMO_ROOMS: ClassroomRoom[] = [
  ...['101', '102', '108', '201', '202', '203', '204', '301', '302', '305', '401', '405'].map((r, i) => ({
    id: `jxA-${r}`,
    building: '教学楼A',
    room: `A${r}`,
    capacity: i % 3 === 0 ? 60 : 48,
    occupied: false,
  })),
  ...['105', '202', '203', '204', '301', '302', '305', '306', '401'].map((r, i) => ({
    id: `jxB-${r}`,
    building: '教学楼B',
    room: `B${r}`,
    capacity: i % 2 === 0 ? 54 : 42,
    occupied: false,
  })),
  ...['201', '301', '302', '401', '405'].map((r) => ({
    id: `sx-${r}`,
    building: '实训楼',
    room: `${r}机房`,
    capacity: 50,
    occupied: false,
  })),
];

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const OCCUPYING_COURSES = ['基础会计', '大学英语（三）', '高等数学（经管类）', '市场营销实务', '大数据财务分析', '管理学原理', '跨境电商实务'];

export function queryDemoClassrooms(query: ClassroomQuery): ClassroomResult {
  const rooms = DEMO_ROOMS.filter((room) => query.building === '全部' || room.building === query.building).map(
    (room): ClassroomRoom => {
      const seed = hashString(`${room.id}|${query.week}|${query.weekday}|${query.startPeriod}-${query.endPeriod}`);
      const occupied = seed % 100 < 44;
      return {
        ...room,
        occupied,
        courseName: occupied ? OCCUPYING_COURSES[seed % OCCUPYING_COURSES.length] : undefined,
      };
    },
  );
  rooms.sort((a, b) => Number(a.occupied) - Number(b.occupied) || a.building.localeCompare(b.building) || a.room.localeCompare(b.room));
  return { query, rooms, queriedAt: Date.now(), source: 'demo' };
}

// ── Library ──────────────────────────────────────────────────────────────────

export const DEMO_BRANCHES = ['全部', '清远校区图书馆', '广州校区图书馆'] as const;
export const DEMO_HOTWORDS = ['基础会计', '活着', 'Python', '跨境电商', '明朝那些事儿', '管理学', '经济学原理', '社会心理学'];

export const DEMO_BOOKS: LibraryBook[] = [
  {
    id: 'bk-001',
    title: '活着',
    author: '余华',
    publisher: '作家出版社',
    year: '2012',
    isbn: '9787506365437',
    callNumber: 'I247.57/8021',
    location: '清远校区图书馆 3F 文学借阅区',
    branches: ['清远校区图书馆', '广州校区图书馆'],
    available: 3,
    total: 6,
    summary: '讲述福贵一生的苦难与坚韧，余华代表作。',
  },
  {
    id: 'bk-002',
    title: '被讨厌的勇气',
    author: '岸见一郎 / 古贺史健',
    publisher: '机械工业出版社',
    year: '2015',
    isbn: '9787111495482',
    callNumber: 'B821/1234',
    location: '清远校区图书馆 2F 社科借阅区',
    branches: ['清远校区图书馆'],
    available: 2,
    total: 4,
    summary: '阿德勒心理学的对话式入门读物。',
  },
  {
    id: 'bk-003',
    title: '置身事内：中国政府与经济发展',
    author: '兰小欢',
    publisher: '上海人民出版社',
    year: '2021',
    isbn: '9787208171336',
    callNumber: 'F120/2245',
    location: '清远校区图书馆 4F 经管借阅区',
    branches: ['清远校区图书馆', '广州校区图书馆'],
    available: 2,
    total: 3,
    summary: '从地方政府投融资视角理解中国经济运行。',
  },
  {
    id: 'bk-004',
    title: '明朝那些事儿（第1部）',
    author: '当年明月',
    publisher: '浙江人民出版社',
    year: '2011',
    isbn: '9787213048210',
    callNumber: 'K248/9012',
    location: '清远校区图书馆 3F 历史借阅区',
    branches: ['清远校区图书馆'],
    available: 4,
    total: 8,
    summary: '以通俗笔法讲述明代三百年历史。',
  },
  {
    id: 'bk-005',
    title: '基础会计（第8版）',
    author: '陈国辉 / 迟旭升',
    publisher: '东北财经大学出版社',
    year: '2023',
    isbn: '9787565441234',
    callNumber: 'F230/7465',
    location: '清远校区图书馆 4F 经管借阅区',
    branches: ['清远校区图书馆', '广州校区图书馆'],
    available: 5,
    total: 10,
    summary: '会计学专业基础教材，含凭证、账簿与报表实训。',
  },
  {
    id: 'bk-006',
    title: '大数据财务分析',
    author: '张莉 / 王伟',
    publisher: '高等教育出版社',
    year: '2024',
    isbn: '9787040567890',
    callNumber: 'F232/1240',
    location: '清远校区图书馆 4F 经管借阅区',
    branches: ['清远校区图书馆'],
    available: 3,
    total: 3,
    summary: '财务数据采集、清洗与可视化分析项目化教材。',
  },
  {
    id: 'bk-007',
    title: '跨境电商实务',
    author: '肖旭',
    publisher: '高等教育出版社',
    year: '2022',
    isbn: '9787040554321',
    callNumber: 'F713.36/9021',
    location: '清远校区图书馆 4F 经管借阅区',
    branches: ['清远校区图书馆', '广州校区图书馆'],
    available: 2,
    total: 4,
    summary: '覆盖选品、店铺运营、跨境物流与结算全流程。',
  },
  {
    id: 'bk-008',
    title: '经济学原理（微观经济学分册）',
    author: 'N. 格里高利·曼昆',
    publisher: '北京大学出版社',
    year: '2020',
    isbn: '9787301256909',
    callNumber: 'F0/6040',
    location: '清远校区图书馆 4F 经管借阅区',
    branches: ['清远校区图书馆'],
    available: 1,
    total: 5,
    summary: '经典经济学入门教材，第 8 版。',
  },
  {
    id: 'bk-009',
    title: 'Python编程：从入门到实践（第3版）',
    author: '埃里克·马瑟斯',
    publisher: '人民邮电出版社',
    year: '2023',
    isbn: '9787115546081',
    callNumber: 'TP311.56/6081',
    location: '清远校区图书馆 5F 科技借阅区',
    branches: ['清远校区图书馆', '广州校区图书馆'],
    available: 0,
    total: 4,
    summary: '零基础 Python 教程，含数据分析与 Web 项目。',
  },
  {
    id: 'bk-010',
    title: '平凡的世界（全三册）',
    author: '路遥',
    publisher: '北京十月文艺出版社',
    year: '2017',
    isbn: '9787530216781',
    callNumber: 'I247.57/6732',
    location: '清远校区图书馆 3F 文学借阅区',
    branches: ['清远校区图书馆', '广州校区图书馆'],
    available: 3,
    total: 6,
    summary: '茅盾文学奖经典，黄土高原上的普通人奋斗史。',
  },
  {
    id: 'bk-011',
    title: '社会心理学（第11版）',
    author: '戴维·迈尔斯',
    publisher: '人民邮电出版社',
    year: '2016',
    isbn: '9787115412345',
    callNumber: 'C912.6/3144',
    location: '清远校区图书馆 2F 社科借阅区',
    branches: ['广州校区图书馆'],
    available: 1,
    total: 2,
    summary: '社会心理学领域广泛使用的通识教材。',
  },
  {
    id: 'bk-012',
    title: '管理学（第13版）',
    author: '斯蒂芬·罗宾斯 / 玛丽·库尔特',
    publisher: '中国人民大学出版社',
    year: '2022',
    isbn: '9787300281234',
    callNumber: 'C93/6044',
    location: '清远校区图书馆 4F 经管借阅区',
    branches: ['清远校区图书馆', '广州校区图书馆'],
    available: 4,
    total: 6,
    summary: '计划、组织、领导、控制四大职能系统讲解。',
  },
  {
    id: 'bk-013',
    title: '岭南建筑与民俗文化',
    author: '陈泽泓',
    publisher: '广东人民出版社',
    year: '2019',
    isbn: '9787218134567',
    callNumber: 'TU-092/7433',
    location: '清远校区图书馆 3F 地方文献区',
    branches: ['清远校区图书馆'],
    available: 2,
    total: 2,
    summary: '镬耳屋、骑楼与侨乡建筑里的岭南生活史。',
  },
];

export function searchDemoBooks(query: string, branch: string, page: number = 1, pageSize: number = 8): LibrarySearchResult {
  const q = query.trim().toLowerCase();
  const filtered = DEMO_BOOKS.filter((book) => {
    const branchOk = branch === '全部' || book.branches.includes(branch);
    if (!branchOk) return false;
    if (!q) return true;
    return [book.title, book.author, book.publisher ?? '', book.isbn ?? '', book.callNumber ?? '', book.summary ?? '']
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
  const start = Math.max(0, (page - 1) * pageSize);
  return {
    books: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    query,
    branch,
    searchedAt: Date.now(),
    source: 'demo',
  };
}

export function getDemoBookCopies(book: LibraryBook): LibraryCopy[] {
  const copies: LibraryCopy[] = [];
  const total = Math.min(book.total ?? 0, 8);
  for (let i = 0; i < total; i += 1) {
    const available = i < (book.available ?? 0);
    copies.push({
      barcode: `GDCM${(book.id.replace(/\D/g, '') || '0').padStart(3, '0')}${String(100 + i * 7)}`,
      location: book.location ?? '清远校区图书馆 总服务台',
      status: available ? 'available' : i % 2 === 0 ? 'loaned' : 'reading',
    });
  }
  return copies;
}

export function buildDemoLoans(now: Date = new Date()): LoansSnapshot {
  const key = (offset: number) => toDateKey(addDays(now, offset));
  const loans: LibraryLoan[] = [
    {
      id: 'loan-001',
      title: '置身事内：中国政府与经济发展',
      author: '兰小欢',
      barcode: 'GDCM003107',
      callNumber: 'F120/2245',
      library: '清远校区图书馆',
      loanDate: key(-28),
      dueDate: key(2),
      renewCount: 0,
      maxRenew: 1,
      renewable: true,
    },
    {
      id: 'loan-002',
      title: '大数据财务分析',
      author: '张莉 / 王伟',
      barcode: 'GDCM006107',
      callNumber: 'F232/1240',
      library: '清远校区图书馆',
      loanDate: key(-21),
      dueDate: key(9),
      renewCount: 0,
      maxRenew: 1,
      renewable: true,
    },
    {
      id: 'loan-003',
      title: '活着',
      author: '余华',
      barcode: 'GDCM001100',
      callNumber: 'I247.57/8021',
      library: '清远校区图书馆',
      loanDate: key(-33),
      dueDate: key(-3),
      renewCount: 1,
      maxRenew: 1,
      renewable: false,
    },
    {
      id: 'loan-004',
      title: '被讨厌的勇气',
      author: '岸见一郎 / 古贺史健',
      barcode: 'GDCM002107',
      callNumber: 'B821/1234',
      library: '清远校区图书馆',
      loanDate: key(-16),
      dueDate: key(14),
      renewCount: 1,
      maxRenew: 1,
      renewable: false,
    },
  ];
  return { loans, readerMasked: '202****05', syncedAt: now.getTime(), source: 'demo' };
}

export function buildDemoShelves(now: Date = new Date()): ShelvesSnapshot {
  const books: ShelfBook[] = [
    {
      id: 'shelf-001',
      title: '置身事内：中国政府与经济发展',
      author: '兰小欢',
      isbn: '9787208171336',
      status: 'reading',
      note: '读到第三章：政府投融资与地方债务',
      addedAt: now.getTime() - 6 * 86400000,
    },
    {
      id: 'shelf-002',
      title: '基础会计（第8版）',
      author: '陈国辉 / 迟旭升',
      isbn: '9787565441234',
      status: 'done',
      note: '期末复习用，配套习题已刷完',
      addedAt: now.getTime() - 40 * 86400000,
    },
    {
      id: 'shelf-003',
      title: '被讨厌的勇气',
      author: '岸见一郎 / 古贺史健',
      isbn: '9787111495482',
      status: 'want',
      note: '寒假书单',
      addedAt: now.getTime() - 2 * 86400000,
    },
    {
      id: 'shelf-004',
      title: '平凡的世界（全三册）',
      author: '路遥',
      isbn: '9787530216781',
      status: 'reading',
      note: '第一部第 12 章',
      addedAt: now.getTime() - 11 * 86400000,
    },
    {
      id: 'shelf-005',
      title: '跨境电商实务',
      author: '肖旭',
      isbn: '9787040554321',
      status: 'want',
      note: '下学期选修课预习',
      addedAt: now.getTime() - 1 * 86400000,
    },
  ];
  return { books, syncedAt: now.getTime(), source: 'demo' };
}

// ── Electricity ──────────────────────────────────────────────────────────────

const DEMO_USAGE_WEIGHTS = [3.8, 4.6, 4.2, 5.1, 3.6, 4.8, 4.4, 4.1, 5.3, 3.9, 4.5, 4.7, 4.0, 4.2];

export function demoDailySeries(now: Date = new Date()): ElectricityDay[] {
  return DEMO_USAGE_WEIGHTS.map((kwh, index) => ({
    date: toDateKey(addDays(now, index - (DEMO_USAGE_WEIGHTS.length - 1))),
    kwh,
  }));
}

export function buildDemoElectricity(now: Date = new Date()): ElectricitySnapshot {
  const dailySeries = demoDailySeries(now);
  const totalUsage = dailySeries.reduce((sum, d) => sum + d.kwh, 0);
  const avgDailyKwh = totalUsage / dailySeries.length;
  const balanceKwh = 42.8;
  const today = toDateKey(now);
  return {
    roomLabel: '清远校区 6栋 512',
    balanceKwh,
    balanceUpdatedAt: now.getTime(),
    monthlyUsedKwh: 86.4,
    monthlyLabel: monthKey(now),
    dailySeries,
    readings: [
      { date: toDateKey(addDays(now, -3)), reading: 1281.7 },
      { date: today, reading: 1289.9 },
    ],
    avgDailyKwh: Math.round(avgDailyKwh * 100) / 100,
    estimatedDays: Math.round((balanceKwh / avgDailyKwh) * 10) / 10,
    updatedAt: now.getTime(),
    source: 'demo',
  };
}

// ── Campus network ───────────────────────────────────────────────────────────

export const DEMO_CAMPUS_PORTAL_URL =
  'http://10.200.1.2:8080/eportal/index.jsp?wlanuserip=10.12.34.56&wlanacname=BRAS-QY-01&wlanacip=10.200.0.1&usermac=AA-BB-CC-DD-EE-FF&vlan=1234&ssid=CMCC-EDU';

export function buildDemoPortal(): ParsedPortal {
  const portal = parseCaptivePortalLocation(DEMO_CAMPUS_PORTAL_URL);
  if (!portal) throw new Error('Demo portal URL must be valid');
  return portal;
}
