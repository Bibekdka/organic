import { User } from '@/types';

export const ADMIN_EMAIL = 'bibekdeka97@gmail.com';

export function isAdminUser(user: Pick<User, 'email'> | { email?: string | null } | null | undefined): boolean {
  return (user?.email || '').trim().toLowerCase() === ADMIN_EMAIL;
}

export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getMonthStartEnd(date: Date = new Date()): { start: string; end: string } {
  const year = date.getFullYear();
  const month = date.getMonth();
  const start = getLocalDateString(new Date(year, month, 1));
  const end = getLocalDateString(new Date(year, month + 1, 0));
  return { start, end };
}

export function getTimeMs(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
    if (typeof rec._seconds === 'number') return rec._seconds * 1000;
    if (typeof rec.toMillis === 'function') {
      try {
        return Number((rec.toMillis as () => number)()) || 0;
      } catch {
        return 0;
      }
    }
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}
