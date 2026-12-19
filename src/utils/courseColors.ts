import { coursePalette, type ThemeMode } from '@/theme/tokens';

/**
 * Deterministic course-name → warm pastel palette mapping.
 * Same course name always lands on the same colour across sessions and devices.
 */

export const COURSE_COLOR_COUNT = coursePalette.length;

/** Normalize full-width characters, case and whitespace so "Web 前端 " ≡ "web前端". */
export function normalizeCourseName(name: string): string {
  return (name ?? '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .toLowerCase();
}

/** FNV-1a 32-bit hash over the normalized course name. */
export function hashCourseName(name: string): number {
  const input = normalizeCourseName(name);
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function courseColorIndex(name: string): number {
  return hashCourseName(name) % COURSE_COLOR_COUNT;
}

export interface CourseColor {
  index: number;
  paletteName: string;
  bg: string;
  text: string;
}

export function getCourseColor(name: string, mode: ThemeMode = 'light'): CourseColor {
  const index = courseColorIndex(name);
  const entry = coursePalette[index];
  const pair = mode === 'dark' ? entry.dark : entry.light;
  return { index, paletteName: entry.name, bg: pair.bg, text: pair.text };
}
