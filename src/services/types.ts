import type { NetStatus, ParsedPortal } from '@/utils/campusNetParser';
import type { RawGradeRow } from '@/utils/gradesSummary';
import type { CourseSession, Weekday } from '@/utils/timetableLayout';

export type DataSource = 'demo' | 'live';

// ── Academic ────────────────────────────────────────────────────────────────

export interface TimetableSnapshot {
  sessions: CourseSession[];
  syncedAt: number;
  term: string;
  /** ISO date key (YYYY-MM-DD) of the Monday of week 1. */
  termStart: string;
  currentWeek: number;
  totalWeeks: number;
  source: DataSource;
}

export interface GradesSnapshot {
  rows: RawGradeRow[];
  syncedAt: number;
  source: DataSource;
}

export interface QualityCredentialItem {
  id: string;
  category: string;
  name: string;
  required: number;
  earned: number;
  unit: string;
  note?: string;
}

export interface QualitySnapshot {
  items: QualityCredentialItem[];
  syncedAt: number;
  source: DataSource;
}

export interface ClassroomQuery {
  week: number;
  weekday: Weekday;
  startPeriod: number;
  endPeriod: number;
  /** "全部" or a building name. */
  building: string;
}

export interface ClassroomRoom {
  id: string;
  building: string;
  room: string;
  /** Seats parsed from the live page; null when the server does not state it. */
  capacity: number | null;
  /** true = occupied, false = free, null = unknown (never assume free). */
  occupied: boolean | null;
  courseName?: string;
}

export interface ClassroomResult {
  query: ClassroomQuery;
  rooms: ClassroomRoom[];
  queriedAt: number;
  source: DataSource;
}

export interface AcademicProbeResult {
  reachable: boolean;
  sessionExpired: boolean;
  latencyMs: number;
  status?: number;
  message: string;
}

// ── Library ─────────────────────────────────────────────────────────────────

export interface LibraryBook {
  id: string;
  title: string;
  author: string;
  publisher?: string;
  year?: string;
  isbn?: string;
  callNumber?: string;
  location?: string;
  branches: string[];
  /** null when the OPAC page does not state availability (never fabricate 1). */
  available: number | null;
  total: number | null;
  summary?: string;
  coverUrl?: string;
  /** OPAC item detail path (live results only; never persisted). */
  detailUrl?: string;
}

export interface LibraryCopy {
  barcode: string;
  location: string;
  status: 'available' | 'loaned' | 'reading' | 'unknown';
  dueDate?: string;
}

export interface LibrarySearchResult {
  books: LibraryBook[];
  total: number;
  page: number;
  pageSize: number;
  query: string;
  branch: string;
  searchedAt: number;
  source: DataSource;
}

export interface LibraryLoan {
  id: string;
  title: string;
  author?: string;
  barcode: string;
  marcNo?: string;
  callNumber?: string;
  library: string;
  loanDate: string;
  dueDate: string;
  renewCount: number;
  maxRenew: number;
  renewable: boolean;
  /** Server-provided renew link / checksum parameters (live results only). */
  renewUrl?: string;
  renewChecksum?: string;
}

export interface LoansSnapshot {
  loans: LibraryLoan[];
  readerMasked?: string | null;
  syncedAt: number;
  source: DataSource;
}

export type ShelfStatus = 'want' | 'reading' | 'done';

export interface ShelfBook {
  id: string;
  title: string;
  author?: string;
  isbn?: string;
  marcNo?: string;
  status: ShelfStatus;
  note?: string;
  addedAt: number;
  /** True for books created/edited locally so sync can preserve them. */
  localOnly?: boolean;
}

export interface ShelvesSnapshot {
  books: ShelfBook[];
  syncedAt: number;
  source: DataSource;
  /** Identity keys of books deleted locally so sync never resurrects them. */
  deletedKeys?: string[];
}

export interface ServiceProbeResult {
  ok: boolean;
  latencyMs?: number;
  status?: number;
  message: string;
}

// ── Electricity ─────────────────────────────────────────────────────────────

export interface ElectricityDay {
  /** YYYY-MM-DD */
  date: string;
  kwh: number;
}

export interface ElectricityMeterReading {
  date: string;
  reading: number;
}

export type ElectricitySource = 'demo' | 'manual' | 'endpoint';

export interface ElectricitySnapshot {
  roomLabel: string;
  /** null = balance not recorded yet (e.g. meter-reading-only baseline). */
  balanceKwh: number | null;
  balanceUpdatedAt: number | null;
  monthlyUsedKwh: number;
  monthlyLabel: string;
  /** Exactly 14 days, oldest → newest (ends today). */
  dailySeries: ElectricityDay[];
  readings: ElectricityMeterReading[];
  avgDailyKwh: number;
  /** null = insufficient data (never a fake 999 / "30+ days"). */
  estimatedDays: number | null;
  updatedAt: number;
  source: ElectricitySource;
}

// ── Campus network ──────────────────────────────────────────────────────────

export interface CampusNetSession {
  status: NetStatus;
  portal: ParsedPortal | null;
  probedAt: number;
  message: string;
  probeUrl?: string;
  checkedWifi?: boolean;
}

export interface CampusNetActionResult {
  ok: boolean;
  message: string;
  session?: CampusNetSession;
  /** True when the discovered portal host is not trusted yet; no credentials were sent. */
  untrustedPortal?: boolean;
  portalOrigin?: string;
}
