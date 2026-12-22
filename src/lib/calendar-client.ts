import { Client } from '@microsoft/microsoft-graph-client';
import type { AttendeeResponse, CalendarAttendee, CalendarEvent, MeetingProvider } from '@/utils/meetings';

/**
 * The provider calendars, normalized to CalendarEvent. Both read the
 * primary calendar only, events only, titles, times, places and attendee
 * addresses only: no descriptions, no attachments, nothing written.
 */

/** Events per request; a thirty-day window rarely needs a second page. */
const PAGE = 250;
/** A window with more pages than this is not a person's calendar; what was read still counts. */
const MAX_PAGES = 4;

export interface CalendarClient {
  /** Every event overlapping [from, to), as the provider orders them. */
  events(range: { from: number; to: number }): Promise<CalendarEvent[]>;
}

/**
 * Why the calendar could not be read. `scope`: the token does not cover
 * it (never granted, or revoked since). `disabled`: this install's Google
 * Cloud project has not enabled the Calendar API, which only the owner
 * can fix. Anything else is an ordinary failure.
 */
export class CalendarAccessError extends Error {
  constructor(public readonly kind: 'scope' | 'disabled', message: string) {
    super(message);
    this.name = 'CalendarAccessError';
  }
}

export function calendarClient(provider: MeetingProvider, accessToken: string): CalendarClient {
  return provider === 'google' ? new GoogleCalendarClient(accessToken) : new GraphCalendarClient(accessToken);
}

function lower(email: string | undefined | null): string | undefined {
  const trimmed = (email ?? '').trim().toLowerCase();
  return trimmed || undefined;
}

type GoogleAttendee = {
  email?: string;
  displayName?: string;
  responseStatus?: string;
  self?: boolean;
  resource?: boolean;
  organizer?: boolean;
};

type GoogleEvent = {
  id?: string;
  recurringEventId?: string;
  status?: string;
  summary?: string;
  location?: string;
  eventType?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  organizer?: { email?: string; self?: boolean };
  attendees?: GoogleAttendee[];
};

function googleResponse(status: string | undefined): AttendeeResponse {
  if (status === 'accepted' || status === 'declined' || status === 'tentative') return status;
  return 'none';
}

/** The user's own answer: the attendee flagged `self`, else accepted when they organized it, else none. */
function googleMyResponse(event: GoogleEvent): AttendeeResponse {
  const me = (event.attendees ?? []).find(a => a.self);
  if (me) return googleResponse(me.responseStatus);
  return event.organizer?.self ? 'accepted' : 'none';
}

function googleTime(edge: { dateTime?: string; date?: string } | undefined): string | null {
  if (edge?.dateTime) return edge.dateTime;
  if (edge?.date) return `${edge.date}T00:00:00.000Z`;
  return null;
}

export function normalizeGoogleEvent(event: GoogleEvent): CalendarEvent | null {
  const start = googleTime(event.start);
  const end = googleTime(event.end);
  if (!event.id || !start || !end) return null;
  const attendees: CalendarAttendee[] = [];
  for (const attendee of event.attendees ?? []) {
    const email = lower(attendee.email);
    if (!email) continue;
    attendees.push({
      email,
      ...(attendee.displayName ? { name: attendee.displayName } : {}),
      response: googleResponse(attendee.responseStatus),
      self: Boolean(attendee.self),
      resource: Boolean(attendee.resource),
    });
  }
  return {
    id: event.id,
    ...(event.recurringEventId ? { seriesId: event.recurringEventId } : {}),
    ...(event.summary ? { title: event.summary } : {}),
    start,
    end,
    allDay: Boolean(event.start?.date && !event.start.dateTime),
    ...(event.location ? { location: event.location } : {}),
    cancelled: event.status === 'cancelled',
    ...(lower(event.organizer?.email) ? { organizer: lower(event.organizer?.email) } : {}),
    organizedByMe: Boolean(event.organizer?.self),
    myResponse: googleMyResponse(event),
    attendees,
    kind: !event.eventType || event.eventType === 'default' ? 'default' : 'other',
  };
}

const GOOGLE_FIELDS =
  'nextPageToken,items(id,recurringEventId,status,summary,location,eventType,start,end,organizer(email,self),attendees(email,displayName,responseStatus,self,resource,organizer))';

export class GoogleCalendarClient implements CalendarClient {
  constructor(private readonly accessToken: string) {}

  async events({ from, to }: { from: number; to: number }): Promise<CalendarEvent[]> {
    const events: CalendarEvent[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const params = new URLSearchParams({
        timeMin: new Date(from).toISOString(),
        timeMax: new Date(to).toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: String(PAGE),
        showDeleted: 'false',
        fields: GOOGLE_FIELDS,
      });
      if (pageToken) params.set('pageToken', pageToken);
      const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`, {
        headers: { Authorization: `Bearer ${this.accessToken}`, Accept: 'application/json' },
      });
      if (!response.ok) throw await googleError(response);
      const body = (await response.json()) as { nextPageToken?: string; items?: GoogleEvent[] };
      for (const item of body.items ?? []) {
        const event = normalizeGoogleEvent(item);
        if (event) events.push(event);
      }
      pageToken = body.nextPageToken;
      if (!pageToken) break;
    }
    return events;
  }
}

async function googleError(response: Response): Promise<Error> {
  let reason = '';
  let message = '';
  try {
    const body = (await response.json()) as { error?: { message?: string; errors?: { reason?: string }[] } };
    reason = body.error?.errors?.[0]?.reason ?? '';
    message = body.error?.message ?? '';
  } catch {}
  if (response.status === 401 || reason === 'insufficientPermissions' || /insufficient/i.test(message)) {
    return new CalendarAccessError('scope', `Google Calendar: ${response.status} ${reason || message}`);
  }
  if (reason === 'accessNotConfigured' || /has not been used|is disabled/i.test(message)) {
    return new CalendarAccessError('disabled', `Google Calendar API not enabled: ${message}`);
  }
  return new Error(`Google Calendar request failed: ${response.status} ${reason || message}`);
}

type GraphAttendee = {
  type?: string;
  status?: { response?: string };
  emailAddress?: { name?: string; address?: string };
};

type GraphEvent = {
  id?: string;
  seriesMasterId?: string;
  type?: string;
  subject?: string;
  isCancelled?: boolean;
  isAllDay?: boolean;
  isOrganizer?: boolean;
  responseStatus?: { response?: string };
  location?: { displayName?: string };
  start?: { dateTime?: string; timeZone?: string };
  end?: { dateTime?: string; timeZone?: string };
  organizer?: { emailAddress?: { address?: string } };
  attendees?: GraphAttendee[];
};

function graphResponse(response: string | undefined): AttendeeResponse {
  if (response === 'accepted' || response === 'organizer') return 'accepted';
  if (response === 'declined') return 'declined';
  if (response === 'tentativelyAccepted') return 'tentative';
  return 'none';
}

/** Graph gives wall-clock times in the zone asked for (UTC here) with no offset; make them ISO. */
function graphTime(edge: { dateTime?: string; timeZone?: string } | undefined): string | null {
  if (!edge?.dateTime) return null;
  const text = edge.dateTime.replace(/(\.\d{3})\d+$/, '$1');
  const iso = /(Z|[+-]\d{2}:\d{2})$/.test(text) || edge.timeZone !== 'UTC' ? text : `${text}Z`;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function normalizeGraphEvent(event: GraphEvent, userEmail: string): CalendarEvent | null {
  const start = graphTime(event.start);
  const end = graphTime(event.end);
  if (!event.id || !start || !end) return null;
  const me = userEmail.toLowerCase();
  const attendees: CalendarAttendee[] = [];
  for (const attendee of event.attendees ?? []) {
    const email = lower(attendee.emailAddress?.address);
    if (!email) continue;
    attendees.push({
      email,
      ...(attendee.emailAddress?.name ? { name: attendee.emailAddress.name } : {}),
      response: graphResponse(attendee.status?.response),
      self: email === me,
      resource: attendee.type === 'resource',
    });
  }
  const organizer = lower(event.organizer?.emailAddress?.address);
  return {
    id: event.id,
    ...(event.seriesMasterId ? { seriesId: event.seriesMasterId } : {}),
    ...(event.subject ? { title: event.subject } : {}),
    start,
    end,
    allDay: Boolean(event.isAllDay),
    ...(event.location?.displayName ? { location: event.location.displayName } : {}),
    cancelled: Boolean(event.isCancelled),
    ...(organizer ? { organizer } : {}),
    organizedByMe: Boolean(event.isOrganizer) || (organizer !== undefined && organizer === me),
    myResponse: event.isOrganizer ? 'accepted' : graphResponse(event.responseStatus?.response),
    attendees,
    kind: 'default',
  };
}

const GRAPH_SELECT =
  'id,seriesMasterId,type,subject,isCancelled,isAllDay,isOrganizer,responseStatus,location,start,end,organizer,attendees';

export class GraphCalendarClient implements CalendarClient {
  private readonly client: Client;
  private me: string | null = null;

  constructor(accessToken: string) {
    this.client = Client.init({
      authProvider: done => {
        done(null, accessToken);
      },
    });
  }

  /** The signed-in address, read once: Graph does not flag the user among the attendees. */
  private async whoAmI(): Promise<string> {
    if (this.me) return this.me;
    const profile = (await this.client.api('/me').select('mail,userPrincipalName').get()) as { mail?: string; userPrincipalName?: string };
    this.me = lower(profile.mail) ?? lower(profile.userPrincipalName) ?? '';
    return this.me;
  }

  async events({ from, to }: { from: number; to: number }): Promise<CalendarEvent[]> {
    try {
      const me = await this.whoAmI();
      const events: CalendarEvent[] = [];
      let response = (await this.client
        .api('/me/calendarView')
        .query({ startDateTime: new Date(from).toISOString(), endDateTime: new Date(to).toISOString() })
        .select(GRAPH_SELECT)
        .orderby('start/dateTime')
        .top(PAGE)
        .header('Prefer', 'outlook.timezone="UTC"')
        .get()) as { value?: GraphEvent[]; '@odata.nextLink'?: string };
      for (let page = 0; page < MAX_PAGES; page++) {
        for (const item of response.value ?? []) {
          const event = normalizeGraphEvent(item, me);
          if (event) events.push(event);
        }
        const next = response['@odata.nextLink'];
        if (!next) break;
        response = (await this.client.api(next).header('Prefer', 'outlook.timezone="UTC"').get()) as typeof response;
      }
      return events;
    } catch (error) {
      throw graphError(error);
    }
  }
}

function graphError(error: unknown): Error {
  const status = (error as { statusCode?: number })?.statusCode;
  const code = (error as { code?: string })?.code ?? '';
  if (status === 401 || status === 403 || /AccessDenied|Authorization_RequestDenied|InvalidAuthenticationToken/i.test(code)) {
    return new CalendarAccessError('scope', `Outlook calendar: ${status ?? ''} ${code}`.trim());
  }
  return error instanceof Error ? error : new Error('Outlook calendar request failed');
}
