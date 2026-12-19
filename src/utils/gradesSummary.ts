/**
 * Pure grade analytics: GPA (4.0 scale), credit-weighted average, earned
 * credits, term grouping and un-evaluated course masking.
 *
 * Masking rule: `kz` is the evaluation flag. `kz === 0` (or absent) means the
 * course is evaluated; any non-zero `kz` marks an un-evaluated course whose
 * score & grade point must be hidden and excluded from GPA / average / earned
 * credits (it still counts towards registered credits and maskedCount).
 */

export interface RawGradeRow {
  id?: string;
  term: string;
  courseName: string;
  courseCode?: string;
  credit: number;
  score?: number | null;
  gradeText?: string | null;
  gradePoint?: number | null;
  hours?: number;
  nature?: string;
  examType?: string;
  kz?: number | null;
  passed?: boolean;
}

export interface GradesSummary {
  gpa: number;
  weightedAverage: number;
  earnedCredits: number;
  attemptedCredits: number;
  totalCredits: number;
  gpaCreditHours: number;
  evaluatedCount: number;
  maskedCount: number;
  passedCount: number;
  failedCount: number;
  courseCount: number;
  /** GPA ceiling aligned with the parsed grade points (4.0 default, 5.0 when the school returns 5.0-scale points). */
  gpaScale: 4 | 5;
}

export interface TermGrades {
  term: string;
  label: string;
  rows: RawGradeRow[];
  summary: GradesSummary;
}

export interface GradesReport {
  overall: GradesSummary;
  terms: TermGrades[];
}

export interface GradeDisplay {
  masked: boolean;
  evaluated: boolean;
  scoreText: string;
  gradePointText: string;
  scoreValue: number | null;
  gradePoint: number | null;
  passed: boolean | null;
}

const TEXT_SCORE_MAP: ReadonlyArray<[RegExp, number]> = [
  [/^优秀$/, 95],
  [/^良好$/, 85],
  [/^中等$/, 75],
  [/^及格$/, 65],
  [/^不及格$/, 50],
  [/^合格$/, 75],
  [/^不合格$/, 50],
  [/^通过$/, 75],
  [/^不通过$/, 50],
];

/** Convert five-level / pass-fail wording into a representative numeric score. */
export function gradeTextToScore(text: string | null | undefined): number | null {
  if (!text) return null;
  const cleaned = text.normalize('NFKC').trim();
  for (const [pattern, score] of TEXT_SCORE_MAP) {
    if (pattern.test(cleaned)) return score;
  }
  return null;
}

/** Standard 4.0 grade-point mapping used by the demo & live parser. */
export function scoreToGradePoint(score: number): number {
  if (!Number.isFinite(score)) return 0;
  if (score < 60) return 0;
  if (score >= 90) return 4.0;
  if (score >= 85) return 3.7;
  if (score >= 82) return 3.3;
  if (score >= 78) return 3.0;
  if (score >= 75) return 2.7;
  if (score >= 72) return 2.3;
  if (score >= 68) return 2.0;
  if (score >= 64) return 1.5;
  return 1.0;
}

/** `kz !== 0` (and defined) hides the score and excludes it from GPA. */
export function isGradeMasked(row: Pick<RawGradeRow, 'kz'>): boolean {
  return row.kz !== undefined && row.kz !== null && row.kz !== 0;
}

function resolveScore(row: RawGradeRow): number | null {
  if (typeof row.score === 'number' && Number.isFinite(row.score)) return row.score;
  return gradeTextToScore(row.gradeText);
}

function round(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function formatScoreNumber(score: number): string {
  const rounded = round(score, 1);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Infer the GPA scale ONCE from valid evaluated courses only: un-evaluated
 * (`kz !== 0`) rows and rows without a numeric grade point never affect it.
 */
export function inferGpaScale(rows: readonly RawGradeRow[]): 4 | 5 {
  return rows.some((row) => {
    if (isGradeMasked(row)) return false;
    if (resolveScore(row) === null) return false;
    if (typeof row.gradePoint !== 'number' || !Number.isFinite(row.gradePoint)) return false;
    return row.gradePoint > 4;
  })
    ? 5
    : 4;
}

export function computeSummary(rows: readonly RawGradeRow[], gpaScaleOverride?: 4 | 5): GradesSummary {
  const gpaScale: 4 | 5 = gpaScaleOverride ?? inferGpaScale(rows);
  let totalCredits = 0;
  let attemptedCredits = 0;
  let earnedCredits = 0;
  let gpaPoints = 0;
  let gpaCreditHours = 0;
  let weightedScore = 0;
  let averageCreditHours = 0;
  let evaluatedCount = 0;
  let maskedCount = 0;
  let passedCount = 0;
  let failedCount = 0;

  for (const row of rows) {
    const credit = Number.isFinite(row.credit) ? Math.max(0, row.credit) : 0;
    totalCredits += credit;

    if (isGradeMasked(row)) {
      maskedCount += 1;
      continue;
    }

    const score = resolveScore(row);
    if (score === null) {
      // Evaluated flag is set, but the course carries no mark yet.
      maskedCount += 1;
      continue;
    }

    evaluatedCount += 1;
    attemptedCredits += credit;

    const point =
      typeof row.gradePoint === 'number' && Number.isFinite(row.gradePoint)
        ? Math.min(gpaScale, Math.max(0, row.gradePoint))
        : scoreToGradePoint(score);
    gpaPoints += point * credit;
    gpaCreditHours += credit;
    weightedScore += score * credit;
    averageCreditHours += credit;

    const passed = typeof row.passed === 'boolean' ? row.passed : score >= 60;
    if (passed) {
      passedCount += 1;
      earnedCredits += credit;
    } else {
      failedCount += 1;
    }
  }

  return {
    gpa: gpaCreditHours > 0 ? round(gpaPoints / gpaCreditHours, 2) : 0,
    weightedAverage: averageCreditHours > 0 ? round(weightedScore / averageCreditHours, 2) : 0,
    earnedCredits: round(earnedCredits, 2),
    attemptedCredits: round(attemptedCredits, 2),
    totalCredits: round(totalCredits, 2),
    gpaCreditHours: round(gpaCreditHours, 2),
    evaluatedCount,
    maskedCount,
    passedCount,
    failedCount,
    courseCount: rows.length,
    gpaScale,
  };
}

/** Whether the score of a row may be rendered at all. */
export function describeGrade(row: RawGradeRow): GradeDisplay {
  if (isGradeMasked(row)) {
    return {
      masked: true,
      evaluated: false,
      scoreText: '未评',
      gradePointText: '—',
      scoreValue: null,
      gradePoint: null,
      passed: null,
    };
  }
  const score = resolveScore(row);
  if (score === null) {
    return {
      masked: false,
      evaluated: false,
      scoreText: '—',
      gradePointText: '—',
      scoreValue: null,
      gradePoint: null,
      passed: null,
    };
  }
  const point =
    typeof row.gradePoint === 'number' && Number.isFinite(row.gradePoint)
      ? Math.min(5, Math.max(0, row.gradePoint))
      : scoreToGradePoint(score);
  const passed = typeof row.passed === 'boolean' ? row.passed : score >= 60;
  return {
    masked: false,
    evaluated: true,
    scoreText: formatScoreNumber(score),
    gradePointText: point.toFixed(1),
    scoreValue: score,
    gradePoint: point,
    passed,
  };
}

function termSortKey(term: string): number {
  const match = term.match(/(\d{4})\D+(\d{4})\D+(\d)/);
  if (match) {
    return Number(match[1]) * 10000 + Number(match[2]) * 10 + Number(match[3]);
  }
  const yearOnly = term.match(/(\d{4})/);
  if (yearOnly) return Number(yearOnly[1]) * 100000;
  return 0;
}

/** "2025-2026-1" → "2025-2026 学年 第 1 学期"; unknown formats pass through. */
export function formatTermLabel(term: string): string {
  const match = term.match(/^(\d{4})\D+(\d{4})\D+(\d+)\s*$/);
  if (match) {
    return `${match[1]}-${match[2]} 学年 第 ${match[3]} 学期`;
  }
  return term;
}

/** Group by term, newest term first, preserving row order inside each term. */
export function groupGradesByTerm(rows: readonly RawGradeRow[], gpaScale?: 4 | 5): TermGrades[] {
  const unifiedScale = gpaScale ?? inferGpaScale(rows);
  const map = new Map<string, RawGradeRow[]>();
  for (const row of rows) {
    const key = row.term || '未分学期';
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  const terms = [...map.entries()].map(([term, termRows]) => ({
    term,
    label: formatTermLabel(term),
    rows: termRows,
    summary: computeSummary(termRows, unifiedScale),
  }));
  terms.sort((a, b) => termSortKey(b.term) - termSortKey(a.term) || b.term.localeCompare(a.term));
  return terms;
}

export function summarizeGrades(rows: readonly RawGradeRow[]): GradesReport {
  const gpaScale = inferGpaScale(rows);
  return {
    overall: computeSummary(rows, gpaScale),
    terms: groupGradesByTerm(rows, gpaScale),
  };
}
