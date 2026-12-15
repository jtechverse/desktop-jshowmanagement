import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Seconds -> "1:05:00" / "05:00" (negative overtime keeps the sign). */
export function formatDuration(totalSec: number): string {
  const sign = totalSec < 0 ? '-' : '';
  const abs = Math.abs(Math.round(totalSec));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${sign}${h}:${mm}:${ss}` : `${sign}${mm}:${ss}`;
}

/** "10m 30s" compact human duration for chips/cards. */
export function formatDurationShort(totalSec: number): string {
  if (totalSec === 0) return '0s';
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h}j`);
  if (m) parts.push(`${m}m`);
  if (s || !parts.length) parts.push(`${s}s`);
  return parts.join(' ');
}

export function formatDateTime(isoOrNull: string | null | undefined): string {
  if (!isoOrNull) return '—';
  const d = new Date(isoOrNull);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatClock(date: Date): string {
  return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function formatIDR(amount: number): string {
  return `Rp${amount.toLocaleString('id-ID')}`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

export function minutesSecondsToSec(minutes: number, seconds: number): number {
  return Math.max(0, Math.floor(minutes) * 60 + Math.floor(seconds));
}

export function secToMinutesSeconds(totalSec: number): { minutes: number; seconds: number } {
  return { minutes: Math.floor(totalSec / 60), seconds: totalSec % 60 };
}

/** Seconds -> "HH:MM:SS" (with ".5" fraction when present), used for Resolume timecodes. */
export function formatTimecode(totalSec: number): string {
  const safe = Math.max(0, totalSec);
  const whole = Math.floor(safe);
  const frac = safe - whole;
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  if (frac < 0.01) return base;
  const fracText = frac.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return `${base}${fracText.slice(1)}`;
}

/**
 * Parse a user timecode into seconds. Accepts "HH:MM:SS[.fff]", "MM:SS[.fff]",
 * or a bare number of seconds. Returns null when invalid.
 */
export function parseTimecode(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const parts = trimmed.split(':');
  if (parts.length !== 2 && parts.length !== 3) return null;
  if (!parts.every((p, i) => (i === parts.length - 1 ? /^\d+(\.\d+)?$/.test(p) : /^\d+$/.test(p)))) {
    return null;
  }
  const nums = parts.map(Number);
  const seconds = nums[nums.length - 1]!;
  const minutes = nums[nums.length - 2]!;
  const hours = parts.length === 3 ? nums[0]! : 0;
  if (parts.length === 3 && (minutes >= 60 || seconds >= 60)) return null;
  if (parts.length === 2 && seconds >= 60) return null;
  return hours * 3600 + minutes * 60 + seconds;
}
