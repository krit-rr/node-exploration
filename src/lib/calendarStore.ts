import { getSupabaseAdmin } from './supabaseAdmin';
import { isMissingStore } from './contactsStore';
import type { Meeting } from '@/utils/meetings';

/**
 * The meetings ahead, as the prep view last saw them. The digest runs
 * under the cron secret with no provider token, so it reads this snapshot
 * instead of the calendar; stale is fine, since only meetings still ahead
 * are shown. `available: false` until the migration runs.
 */

export interface CalendarSnapshot {
  meetings: Meeting[];
  /** The reader's time zone when the snapshot was taken, for the digest's clock. */
  timeZone: string | null;
  updatedAt: string | null;
}

function isMeeting(value: unknown): value is Meeting {
  if (!value || typeof value !== 'object') return false;
  const m = value as Partial<Meeting>;
  return typeof m.id === 'string' && typeof m.title === 'string' && typeof m.start === 'string' && typeof m.end === 'string' && Array.isArray(m.people);
}

export async function getCalendarSnapshot(owner: string): Promise<{ available: boolean; snapshot: CalendarSnapshot | null }> {
  const { data, error } = await getSupabaseAdmin()
    .from('calendar_snapshots')
    .select('meetings, time_zone, updated_at')
    .eq('owner_email', owner)
    .maybeSingle();
  if (error) {
    if (isMissingStore(error)) return { available: false, snapshot: null };
    throw new Error(`Failed to read the calendar snapshot: ${error.message}`);
  }
  if (!data) return { available: true, snapshot: null };
  const row = data as { meetings?: unknown; time_zone?: string | null; updated_at?: string | null };
  return {
    available: true,
    snapshot: {
      meetings: Array.isArray(row.meetings) ? row.meetings.filter(isMeeting) : [],
      timeZone: row.time_zone ?? null,
      updatedAt: row.updated_at ?? null,
    },
  };
}

export async function saveCalendarSnapshot(owner: string, meetings: Meeting[], timeZone: string | null): Promise<{ available: boolean }> {
  const { error } = await getSupabaseAdmin()
    .from('calendar_snapshots')
    .upsert({ owner_email: owner, meetings, time_zone: timeZone, updated_at: new Date().toISOString() }, { onConflict: 'owner_email' });
  if (error) {
    if (isMissingStore(error)) return { available: false };
    throw new Error(`Failed to save the calendar snapshot: ${error.message}`);
  }
  return { available: true };
}
