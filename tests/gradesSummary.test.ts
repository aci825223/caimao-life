import { buildQualityItemsFromGrades, parseLianyiGradesPayload, parseLianyiQualityPayload } from '@/utils/lianyiProtocol';
import { describe, expect, it } from 'vitest';
import {
  computeSummary,
  describeGrade,
  formatTermLabel,
  gradeTextToScore,
  groupGradesByTerm,
  inferGpaScale,
  isGradeMasked,
  scoreToGradePoint,
  summarizeGrades,
  type RawGradeRow,
} from '@/utils/gradesSummary';

const rows: RawGradeRow[] = [
  // 2024-2025-2
  { term: '2024-2025-2', courseName: '大学英语（二）', credit: 3, score: 88, kz: 0, nature: '必修' },
  { term: '2024-2025-2', courseName: '体育（二）', credit: 1, gradeText: '优秀', kz: 0, nature: '必修' },
  { term: '2024-2025-2', courseName: '经济法基础', credit: 3, score: 56, kz: 0, nature: '必修' },
  // 2025-2026-1
  { term: '2025-2026-1', courseName: '基础会计', credit: 4, score: 92, gradePoint: 4.0, kz: 0, nature: '必修' },
  { term: '2025-2026-1', courseName: '管理学原理', credit: 3, score: 85, kz: 0, nature: '必修' },
  { term: '2025-2026-1', courseName: '跨境电商实务', credit: 2, score: 78, kz: 0, nature: '选修' },
  // kz !== 0 → un-evaluated: must be hidden and ignored
  { term: '2025-2026-1', courseName: '岗位实习（未评）', credit: 6, score: 99, gradePoint: 4.0, kz: 1, nature: '必修' },
  // kz absent means evaluated
  { term: '2025-2026-1', courseName: '商务礼仪', credit: 2, gradeText: '良好', nature: '选修' },
];

describe('score & grade point helpers', () => {
  it('maps scores onto the 4.0 scale', () => {
    expect(scoreToGradePoint(95)).toBe(4.0);
    expect(scoreToGradePoint(90)).toBe(4.0);
    expect(scoreToGradePoint(86)).toBe(3.7);
    expect(scoreToGradePoint(83)).toBe(3.3);
    expect(scoreToGradePoint(79)).toBe(3.0);
    expect(scoreToGradePoint(76)).toBe(2.7);
    expect(scoreToGradePoint(73)).toBe(2.3);
    expect(scoreToGradePoint(69)).toBe(2.0);
    expect(scoreToGradePoint(65)).toBe(1.5);
    expect(scoreToGradePoint(60)).toBe(1.0);
    expect(scoreToGradePoint(59)).toBe(0);
  });

  it('converts five-level wording', () => {
    expect(gradeTextToScore('优秀')).toBe(95);
    expect(gradeTextToScore('良好')).toBe(85);
    expect(gradeTextToScore('中等')).toBe(75);
    expect(gradeTextToScore('及格')).toBe(65);
    expect(gradeTextToScore('不及格')).toBe(50);
    expect(gradeTextToScore('合格')).toBe(75);
    expect(gradeTextToScore('未知')).toBeNull();
  });
});

describe('un-evaluated course masking (kz !== 0)', () => {
  it('masks only when kz is defined and non-zero', () => {
    expect(isGradeMasked({ kz: 0 })).toBe(false);
    expect(isGradeMasked({})).toBe(false);
    expect(isGradeMasked({ kz: null })).toBe(false);
    expect(isGradeMasked({ kz: 1 })).toBe(true);
    expect(isGradeMasked({ kz: -1 })).toBe(true);
  });

  it('hides score & GPA for masked rows', () => {
    const masked = describeGrade(rows[6]);
    expect(masked.masked).toBe(true);
    expect(masked.evaluated).toBe(false);
    expect(masked.scoreText).toBe('未评');
    expect(masked.gradePointText).toBe('—');
    expect(masked.scoreValue).toBeNull();
    expect(masked.gradePoint).toBeNull();
    expect(masked.passed).toBeNull();
  });

  it('never leaks the raw score of a masked row into summary or display', () => {
    const withMasked = computeSummary([rows[3], rows[6]]);
    const withoutMasked = computeSummary([rows[3]]);
    expect(withMasked.gpa).toBe(withoutMasked.gpa);
    expect(withMasked.weightedAverage).toBe(withoutMasked.weightedAverage);
    expect(withMasked.earnedCredits).toBe(4);
    expect(withMasked.evaluatedCount).toBe(1);
    expect(withMasked.maskedCount).toBe(1);
    expect(withMasked.totalCredits).toBe(10);
    expect(withMasked.attemptedCredits).toBe(4);
  });

  it('formats evaluated rows for display', () => {
    expect(describeGrade(rows[0])).toMatchObject({ scoreText: '88', gradePointText: '3.7', passed: true });
    expect(describeGrade(rows[2])).toMatchObject({ scoreText: '56', gradePointText: '0.0', passed: false });
    expect(describeGrade(rows[1])).toMatchObject({ scoreText: '95', gradePointText: '4.0', passed: true });
    expect(describeGrade(rows[4])).toMatchObject({ scoreText: '85', gradePointText: '3.7', passed: true });
  });
});

describe('GPA / weighted average / credits', () => {
  it('computes credit-weighted GPA and average over evaluated courses only', () => {
    // Evaluated rows: (3,88,3.7) (1,95,4.0) (3,56,0.0) (4,92,4.0) (3,85,3.7) (2,78,3.0) (2,85,3.7)
    const credits = 3 + 1 + 3 + 4 + 3 + 2 + 2; // 18
    const gpaPoints = 3 * 3.7 + 1 * 4.0 + 3 * 0 + 4 * 4.0 + 3 * 3.7 + 2 * 3.0 + 2 * 3.7; // 54.5
    const scorePoints = 3 * 88 + 1 * 95 + 3 * 56 + 4 * 92 + 3 * 85 + 2 * 78 + 2 * 85; // 1476
    const summary = computeSummary(rows);
    expect(summary.gpa).toBeCloseTo(gpaPoints / credits, 2); // 3.03
    expect(summary.weightedAverage).toBeCloseTo(scorePoints / credits, 2); // 82
    expect(summary.earnedCredits).toBe(15); // all but the failed 3-credit course
    expect(summary.attemptedCredits).toBe(18);
    expect(summary.totalCredits).toBe(24);
    expect(summary.passedCount).toBe(6);
    expect(summary.failedCount).toBe(1);
    expect(summary.evaluatedCount).toBe(7);
    expect(summary.maskedCount).toBe(1);
    expect(summary.courseCount).toBe(8);
  });

  it('returns zeroed summary for empty input', () => {
    expect(computeSummary([])).toEqual({
      gpa: 0,
      weightedAverage: 0,
      earnedCredits: 0,
      attemptedCredits: 0,
      totalCredits: 0,
      gpaCreditHours: 0,
      evaluatedCount: 0,
      maskedCount: 0,
      passedCount: 0,
      failedCount: 0,
      courseCount: 0,
      gpaScale: 4,
    });
  });
});

describe('term grouping', () => {
  it('orders terms newest first and computes per-term summaries', () => {
    const report = summarizeGrades(rows);
    expect(report.terms.map((t) => t.term)).toEqual(['2025-2026-1', '2024-2025-2']);
    expect(report.terms[0].summary.evaluatedCount).toBe(4);
    expect(report.terms[0].summary.maskedCount).toBe(1);
    expect(report.terms[1].summary.evaluatedCount).toBe(3);
    expect(report.overall.gpa).toBe(computeSummary(rows).gpa);
    expect(report.overall.gpa).toBeGreaterThan(3);
    expect(report.overall.gpa).toBeLessThan(3.2);
  });

  it('formats term labels', () => {
    expect(formatTermLabel('2025-2026-1')).toBe('2025-2026 学年 第 1 学期');
    expect(formatTermLabel('2024-2025-2')).toBe('2024-2025 学年 第 2 学期');
    expect(formatTermLabel('小学期')).toBe('小学期');
  });

  it('keeps independent summaries per group', () => {
    const groups = groupGradesByTerm(rows);
    expect(groups).toHaveLength(2);
    expect(groups[1].summary.gpa).toBeCloseTo((3 * 3.7 + 1 * 4.0 + 3 * 0) / 7, 2);
  });

  it('infers GPA scale once from valid evaluated courses only and applies it to every term', () => {
    const maskedOnlyHigh: RawGradeRow[] = [
      { term: '2025-2026-1', courseName: '已评课程', credit: 2, score: 90, gradePoint: 4.0, kz: 0 },
      // Un-evaluated (kz !== 0) with a 5.0-scale grade point must NOT change scale.
      { term: '2025-2026-2', courseName: '未评课程', credit: 6, score: 99, gradePoint: 4.8, kz: 1 },
    ];
    expect(inferGpaScale(maskedOnlyHigh)).toBe(4);
    const fourScale = summarizeGrades(maskedOnlyHigh);
    expect(fourScale.overall.gpaScale).toBe(4);
    expect(fourScale.overall.gpa).toBeCloseTo(4.0, 2);
    expect(fourScale.terms.every((t) => t.summary.gpaScale === 4)).toBe(true);

    const evaluatedHigh: RawGradeRow[] = [
      { term: '2025-2026-1', courseName: '五级制课程', credit: 3, score: 92, gradePoint: 4.8, kz: 0 },
      { term: '2025-2026-2', courseName: '无绩点课程', credit: 2, score: 85, kz: 0 },
    ];
    const fiveScale = summarizeGrades(evaluatedHigh);
    expect(fiveScale.overall.gpaScale).toBe(5);
    // Every term summary shares the single unified 5.0 scale, even if that term has no parsed GPA.
    expect(fiveScale.terms.every((t) => t.summary.gpaScale === 5)).toBe(true);
    expect(fiveScale.terms.find((t) => t.term === '2025-2026-2')?.summary.gpaScale).toBe(5);
    expect(groupGradesByTerm(evaluatedHigh).every((t) => t.summary.gpaScale === 5)).toBe(true);
  });
});

describe('联奕学分汇总边界', () => {
  it('不将否定等级算作通过，保留零分与通过记录', () => {
    const rows = parseLianyiGradesPayload({
      data: ['不及格', '不合格', '不通过', '合格', 0].map((scoreValue, i) => ({
        courseName: '课程' + i, courseCredit: 2, scoreValue,
      })),
    }, '2025-2026-1');
    expect(buildQualityItemsFromGrades(rows)[0]).toMatchObject({ earned: 2, required: 10 });
    expect(rows[4]).toMatchObject({ score: 0, kz: 0 });
  });

  it('无目标学分时不把已获得学分当作达标要求', () => {
    expect(parseLianyiQualityPayload({ data: [
      { classifyName: '选修', needCredit: 0, completedCredit: 6 },
    ] })).toEqual([]);
  });
});
