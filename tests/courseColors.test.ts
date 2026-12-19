import { describe, expect, it } from 'vitest';
import {
  COURSE_COLOR_COUNT,
  courseColorIndex,
  getCourseColor,
  hashCourseName,
  normalizeCourseName,
} from '@/utils/courseColors';
import { coursePalette } from '@/theme/tokens';

describe('courseColors', () => {
  it('always maps a course name to one of the 8 Dawn Chapter pastel pairs', () => {
    expect(COURSE_COLOR_COUNT).toBe(8);
    expect(coursePalette).toHaveLength(8);
    for (const name of ['基础会计', '高等数学', '大学英语', '跨境电商实务', '岭南文化概论', '']) {
      const idx = courseColorIndex(name);
      expect(Number.isInteger(idx)).toBe(true);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(8);
    }
  });

  it('is deterministic for the same name', () => {
    const a = hashCourseName('大数据财务分析');
    const b = hashCourseName('大数据财务分析');
    expect(a).toBe(b);
    expect(courseColorIndex('大数据财务分析')).toBe(courseColorIndex('大数据财务分析'));
  });

  it('normalises whitespace, width and ASCII case before hashing', () => {
    expect(normalizeCourseName(' Web 前端 ')).toBe('web前端');
    expect(normalizeCourseName('Web　前端')).toBe('web前端');
    expect(hashCourseName('Web 前端')).toBe(hashCourseName('web前端'));
    expect(courseColorIndex(' 基础会计 ')).toBe(courseColorIndex('基础会计'));
    expect(courseColorIndex('ＡＢＣ')).toBe(courseColorIndex('abc'));
  });

  it('returns the matching light & dark palette pair with readable contrast roles', () => {
    const name = '市场营销实务';
    const idx = courseColorIndex(name);
    const light = getCourseColor(name, 'light');
    const dark = getCourseColor(name, 'dark');
    expect(light.index).toBe(idx);
    expect(light.bg).toBe(coursePalette[idx].light.bg);
    expect(light.text).toBe(coursePalette[idx].light.text);
    expect(dark.bg).toBe(coursePalette[idx].dark.bg);
    expect(dark.text).toBe(coursePalette[idx].dark.text);
    expect(light.bg).not.toBe(dark.bg);
    expect(light.paletteName).toBe(coursePalette[idx].name);
  });

  it('spreads a realistic set of course names across multiple colours', () => {
    const names = [
      '习近平新时代中国特色社会主义思想概论',
      '大学英语',
      '高等数学（经管类）',
      '基础会计',
      '经济学基础',
      '管理学原理',
      '计算机应用基础',
      '体育（羽毛球）',
      '商务礼仪',
      '市场营销实务',
      '大数据财务分析',
      '岭南文化概论',
      '跨境电商实务',
    ];
    const distinct = new Set(names.map(courseColorIndex));
    expect(distinct.size).toBeGreaterThanOrEqual(5);
  });
});
