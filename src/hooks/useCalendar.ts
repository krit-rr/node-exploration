'use client';

import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import type { Meeting } from '@/utils/meetings';
import type { Trip } from '@/utils/geo';

/**
 * The calendar sync from the client's side: a few steps per visit, and
 * the status line that says how far back the meetings reach.
 */

/** Steps per visit: each re-reads the last week and walks one more month into the past. */
export const CALENDAR_PAGES_PER_VISIT = 3;

export interface CalendarStatus {
  connected: boolean;
  persisted: boolean;
  cursor: { beforeTime: string | null; pages: number; messages: number; done: boolean } | null;
  /** Set after a sync step that could not read: the Calendar API is not enabled on this install's Google project. */
  problem?: 'api_disabled';
}

export interface CalendarSyncResult {
  connected: boolean;
  meetings: number;
  done: boolean;
  problem?: 'api_disabled';
}

/** Run up to `pages` sync steps, stopping early when the walk is done or the server cannot persist. */
export async function syncCalendarPages(pages: number, isCancelled: () => boolean = () => false): Promise<CalendarSyncResult> {
  let meetings = 0;
  let connected = true;
  let done = false;
  let problem: 'api_disabled' | undefined;
  for (let page = 0; page < pages && !isCancelled(); page++) {
    const response = await fetch('/api/calendar', { method: 'POST' }).catch(() => null);
    if (!response?.ok) break;
    const body = await response.json().catch(() => null);
    if (!body) break;
    if (body.connected === false) {
      connected = false;
      break;
    }
    if (body.problem === 'api_disabled') problem = 'api_disabled';
    meetings += Number(body.meetings) || 0;
    done = Boolean(body.done);
    if (!body.persisted || body.done) break;
  }
  return { connected, meetings, done, problem };
}

async function fetchStatus(): Promise<CalendarStatus> {
  const response = await fetch('/api/calendar');
  if (!response.ok) throw new Error(`Calendar status failed: ${response.status}`);
  const body = await response.json();
  return { connected: Boolean(body.connected), persisted: Boolean(body.persisted), cursor: body.cursor ?? null };
}

/** How far back the meetings reach, shared across the pages that show it. */
export function useCalendarStatus(enabled: boolean) {
  const { data: session } = useSession();
  const userEmail = session?.user?.email ?? null;
  return useQuery({
    queryKey: ['calendar-status', userEmail],
    queryFn: fetchStatus,
    enabled: enabled && Boolean(userEmail),
    staleTime: 60 * 1000,
    retry: false,
  });
}

/** The meetings ahead and the trips read from the calendar, once per visit, shared across the pages that show them. Empty until the calendar is connected. */
export function useUpcomingMeetings(enabled: boolean) {
  const { data: session } = useSession();
  const userEmail = session?.user?.email ?? null;
  return useQuery({
    queryKey: ['upcoming-meetings', userEmail],
    queryFn: async (): Promise<{ connected: boolean; meetings: Meeting[]; trips: Trip[] }> => {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const response = await fetch(`/api/calendar/upcoming?tz=${encodeURIComponent(timeZone ?? '')}`);
      if (!response.ok) throw new Error(`Upcoming meetings failed: ${response.status}`);
      const body = await response.json();
      return {
        connected: Boolean(body.connected),
        meetings: Array.isArray(body.meetings) ? (body.meetings as Meeting[]) : [],
        trips: Array.isArray(body.trips) ? (body.trips as Trip[]) : [],
      };
    },
    enabled: enabled && Boolean(userEmail),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
}
