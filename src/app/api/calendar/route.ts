import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { mergeProviderContacts } from '@/lib/contactsStore';
import { rateLimit } from '@/lib/rateLimit';
import { calendarClient, CalendarAccessError } from '@/lib/calendar-client';
import { EMPTY_SYNC_CURSOR, getSyncCursor, saveSyncCursor } from '@/lib/syncStore';
import {
  advanceCalendarCursor,
  calendarCursorKey,
  calendarWindow,
  contactsFromMeetings,
  meetingsFromEvents,
  recentWindow,
  type CalendarEvent,
  type MeetingProvider,
} from '@/utils/meetings';

/**
 * Calendar as interactions.
 * GET  /api/calendar: whether the calendar is connected and how far back
 *      the meetings reach.
 * POST /api/calendar: one step of the sync. The last week is always
 *      re-read, so yesterday's meeting is a touch today; then one more
 *      thirty-day page of the past is read, until the walk reaches two
 *      years back. Everything found is merged like a mailbox page: history
 *      combined, never replaced.
 */
async function identify(request: NextRequest) {
  const token = await getToken({ req: request });
  if (token?.error === 'RefreshTokenError') return { error: NextResponse.json({ error: 'Session expired, please sign in again' }, { status: 401 }) };
  if (!token?.email) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  const owner = token.email.toLowerCase();
  const provider = token.provider;
  if (provider !== 'google' && provider !== 'microsoft-entra-id') {
    // A demo session has no calendar.
    return { owner, provider: null, accessToken: null, connected: false };
  }
  return { owner, provider: provider as MeetingProvider, accessToken: token.accessToken ?? null, connected: Boolean(token.calendar) };
}

export async function GET(request: NextRequest) {
  const who = await identify(request);
  if ('error' in who) return who.error;
  if (!who.provider || !who.connected) return NextResponse.json({ connected: false, persisted: false, cursor: null });
  try {
    const state = await getSyncCursor(who.owner, calendarCursorKey(who.provider));
    const response = NextResponse.json({ connected: true, persisted: state.available, cursor: state.cursor });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    console.error('Calendar status failed:', error);
    return NextResponse.json({ error: 'Failed to read the calendar state' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const who = await identify(request);
  if ('error' in who) return who.error;
  if (!who.provider || !who.connected || !who.accessToken) return NextResponse.json({ connected: false });

  // A visit takes a few steps; each is one or two calendar reads.
  const limited = rateLimit(`calendar-sync:${who.owner}`, { limit: 6, windowMs: 60_000 });
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'Too many calendar requests, slow down' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } }
    );
  }

  const key = calendarCursorKey(who.provider);
  try {
    const state = await getSyncCursor(who.owner, key);
    if (!state.available) return NextResponse.json({ connected: true, persisted: false, done: true, meetings: 0 });
    const previous = state.cursor ?? EMPTY_SYNC_CURSOR;
    const now = Date.now();
    const client = calendarClient(who.provider, who.accessToken);

    const events: CalendarEvent[] = await client.events(recentWindow(now));
    const older = calendarWindow(previous, now);
    const olderEvents = older ? await client.events(older) : [];

    const recentMeetings = meetingsFromEvents(events, { userEmail: who.owner, now });
    const olderMeetings = meetingsFromEvents(olderEvents, { userEmail: who.owner, now });
    const meetings = meetingsFromEvents([...events, ...olderEvents], { userEmail: who.owner, now });
    const contacts = contactsFromMeetings(meetings, who.provider);

    const merge = await mergeProviderContacts(who.owner, who.provider, contacts);
    if (!merge.available) return NextResponse.json({ connected: true, persisted: false, done: true, meetings: 0 });

    const next = older ? advanceCalendarCursor(previous, older, olderMeetings.length, now) : { ...previous, done: true };
    const saved = await saveSyncCursor(who.owner, key, next);
    return NextResponse.json({
      connected: true,
      persisted: saved.available,
      done: next.done,
      meetings: meetings.length,
      recent: recentMeetings.length,
      people: contacts.length,
      total: next.messages,
      oldest: next.beforeTime,
    });
  } catch (error) {
    if (error instanceof CalendarAccessError) {
      if (error.kind === 'scope') return NextResponse.json({ connected: false, reason: 'scope' });
      return NextResponse.json({ connected: true, persisted: true, done: true, meetings: 0, problem: 'api_disabled' });
    }
    console.error('Calendar sync failed:', error);
    return NextResponse.json({ error: 'Failed to read the calendar' }, { status: 500 });
  }
}
