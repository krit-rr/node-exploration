import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { rateLimit } from '@/lib/rateLimit';
import { calendarClient, CalendarAccessError } from '@/lib/calendar-client';
import { saveCalendarSnapshot } from '@/lib/calendarStore';
import { tripWindow, upcomingMeetings, type MeetingProvider } from '@/utils/meetings';
import { safeTimeZone } from '@/utils/meetingPrep';
import { tripsFromEvents } from '@/lib/places/recognize';

/**
 * GET /api/calendar/upcoming: the meetings of the next two weeks (and the
 * last day, for a note while it is fresh), each with the people in it, so
 * the client can lay a person card beside every attendee. The result is
 * also kept as the owner's snapshot, which the Monday digest reads since
 * it has no provider token of its own. `?tz=` is the reader's time zone,
 * kept with the snapshot for the digest's clock. The read goes further
 * ahead than the meetings shown, so trips (an all-day "Berlin", a meeting
 * with an address) are known weeks out.
 */
export async function GET(request: NextRequest) {
  const token = await getToken({ req: request });
  if (token?.error === 'RefreshTokenError') return NextResponse.json({ error: 'Session expired, please sign in again' }, { status: 401 });
  if (!token?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const provider = token.provider;
  if ((provider !== 'google' && provider !== 'microsoft-entra-id') || !token.calendar || !token.accessToken) {
    return NextResponse.json({ connected: false, meetings: [], trips: [] });
  }
  const owner = token.email.toLowerCase();

  const limited = rateLimit(`calendar-upcoming:${owner}`, { limit: 10, windowMs: 60_000 });
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'Too many calendar requests, slow down' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } }
    );
  }

  try {
    const now = Date.now();
    const events = await calendarClient(provider as MeetingProvider, token.accessToken).events(tripWindow(now));
    const meetings = upcomingMeetings(events, { userEmail: owner, now });
    const trips = tripsFromEvents(events);
    const timeZone = safeTimeZone(request.nextUrl.searchParams.get('tz')) ?? null;
    let persisted = false;
    try {
      persisted = (await saveCalendarSnapshot(owner, meetings, timeZone)).available;
    } catch (error) {
      // The page has its meetings either way; only the digest loses them.
      console.error('Could not save the calendar snapshot:', error);
    }
    const response = NextResponse.json({ connected: true, meetings, trips, persisted });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    if (error instanceof CalendarAccessError) {
      return NextResponse.json({ connected: false, meetings: [], trips: [], reason: error.kind });
    }
    console.error('Upcoming meetings failed:', error);
    return NextResponse.json({ error: 'Failed to read the calendar' }, { status: 500 });
  }
}
