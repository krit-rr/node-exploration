import type { Contact } from '@/types';
import { isAutomatedAddress } from '@/utils/addresses';
import type { SyncCursor } from '@/lib/syncStore';

/**
 * Calendar as interactions. A meeting is a touch like an email: the
 * rhythm model, the orbit map, tie strength and the reconnect queue all
 * read it, and someone the user only ever meets gets a row of their own.
 * These are the rules that turn a provider's events into that history;
 * the provider clients only normalize, and the route only merges.
 */

export type MeetingProvider = 'google' | 'microsoft-entra-id';

export type AttendeeResponse = 'accepted' | 'declined' | 'tentative' | 'none';

export interface CalendarAttendee {
  /** Lower-cased address. */
  email: string;
  name?: string;
  response: AttendeeResponse;
  /** The signed-in user. */
  self: boolean;
  /** A room or a piece of equipment, never a person. */
  resource: boolean;
}

export interface CalendarEvent {
  id: string;
  /** The recurring series this instance belongs to, when it does. */
  seriesId?: string;
  title?: string;
  /** ISO times; an all-day event starts at midnight UTC. */
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  cancelled: boolean;
  /** Lower-cased organizer address, when the provider gives one. */
  organizer?: string;
  organizedByMe: boolean;
  myResponse: AttendeeResponse;
  attendees: CalendarAttendee[];
  /** Out-of-office blocks, focus time, birthdays and working-location entries are not meetings. */
  kind: 'default' | 'other';
}

export interface MeetingPerson {
  email: string;
  name?: string;
}

/** A meeting that counts: with one to twelve other people. The sync keeps only ended ones; the prep view keeps the coming ones. */
export interface Meeting {
  id: string;
  seriesId?: string;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  location?: string;
  organizedByMe: boolean;
  people: MeetingPerson[];
}

/** More people than this is an event, not a meeting: it says nothing about any one relationship. */
export const MAX_MEETING_PEOPLE = 12;
/** Each visit re-reads this many days so yesterday's meetings arrive without waiting for the walk. */
export const RECENT_DAYS = 7;
/** One page of the walk into the past covers this many days. */
export const CALENDAR_PAGE_DAYS = 30;
/** Two years back, like the mail. */
export const CALENDAR_HORIZON_DAYS = 730;
/** A standing weekly with one person must not crowd their emails out of the fifty interactions a row keeps. */
export const MAX_MEETINGS_PER_PERSON_PER_PAGE = 6;
/** How far ahead the prep view looks. */
export const UPCOMING_DAYS = 14;
/** A meeting that ended this recently is still shown, so a note can be typed while it is fresh. */
export const JUST_ENDED_HOURS = 24;
/** Meetings the prep view keeps, soonest first. */
export const MAX_UPCOMING = 20;
/** How far ahead the calendar is read for trips; the prep view still shows two weeks. */
export const TRIP_HORIZON_DAYS = 45;
/** Of a recurring series, one instance per week counts; a daily standup is one rhythm, not five touches. */
export const SERIES_THINNING_DAYS = 6;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT = 200;

/** The sync_cursors row that tracks the calendar walk, apart from the mailbox's. */
export function calendarCursorKey(provider: MeetingProvider): string {
  return `${provider}:calendar`;
}

function clip(text: string | undefined): string | undefined {
  const cleaned = (text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return cleaned || undefined;
}

function time(iso: string): number {
  return new Date(iso).getTime();
}

/**
 * The people in a meeting other than the user: no rooms, nobody who
 * declined, no automated addresses, each once. The organizer counts even
 * when the provider leaves them out of the attendee list.
 */
export function meetingPeople(event: CalendarEvent, userEmail: string): MeetingPerson[] {
  const me = userEmail.toLowerCase();
  const people = new Map<string, MeetingPerson>();
  const consider = (email: string, name: string | undefined, { self, resource, response }: { self: boolean; resource: boolean; response: AttendeeResponse }) => {
    const address = email.toLowerCase().trim();
    if (self || resource || response === 'declined') return;
    if (!address.includes('@') || address === me || isAutomatedAddress(address)) return;
    if (!people.has(address)) people.set(address, { email: address, ...(name?.trim() ? { name: name.trim().slice(0, MAX_TEXT) } : {}) });
  };
  for (const attendee of event.attendees) consider(attendee.email, attendee.name, attendee);
  if (event.organizer && !event.organizedByMe) consider(event.organizer, undefined, { self: false, resource: false, response: 'accepted' });
  return Array.from(people.values());
}

/**
 * The meetings in a batch of events that count as touches: ended before
 * `now`, not cancelled, not declined by the user, an ordinary event with
 * one to twelve other people. Instances of a recurring series are thinned
 * to one a week. Newest first.
 */
/** One event as a meeting, or null when it is not one: cancelled, declined, not an ordinary event, nobody or a crowd. */
export function asMeeting(event: CalendarEvent, userEmail: string): Meeting | null {
  if (event.cancelled || event.kind !== 'default' || event.myResponse === 'declined') return null;
  const start = time(event.start);
  const end = time(event.end);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  const people = meetingPeople(event, userEmail);
  if (people.length === 0 || people.length > MAX_MEETING_PEOPLE) return null;
  return {
    id: event.id,
    ...(event.seriesId ? { seriesId: event.seriesId } : {}),
    title: clip(event.title) ?? 'Meeting',
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    ...(event.allDay ? { allDay: true } : {}),
    ...(clip(event.location) ? { location: clip(event.location) } : {}),
    organizedByMe: event.organizedByMe,
    people,
  };
}

export function meetingsFromEvents(
  events: CalendarEvent[],
  { userEmail, now = Date.now() }: { userEmail: string; now?: number }
): Meeting[] {
  const seen = new Set<string>();
  const candidates: Meeting[] = [];
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    const meeting = asMeeting(event, userEmail);
    if (!meeting || time(meeting.end) > now) continue;
    candidates.push(meeting);
  }

  candidates.sort((a, b) => time(a.start) - time(b.start));
  const lastKept = new Map<string, number>();
  const kept: Meeting[] = [];
  for (const meeting of candidates) {
    if (meeting.seriesId) {
      const previous = lastKept.get(meeting.seriesId);
      if (previous !== undefined && time(meeting.start) - previous < SERIES_THINNING_DAYS * DAY_MS) continue;
      lastKept.set(meeting.seriesId, time(meeting.start));
    }
    kept.push(meeting);
  }
  return kept.reverse();
}

/**
 * Meetings as the contacts the store merges: one interaction per person
 * per meeting, the user's own invitations counted as sent and other
 * people's as received, the other attendees recorded as participants.
 */
export function contactsFromMeetings(meetings: Meeting[], provider: MeetingProvider): Contact[] {
  type Interaction = NonNullable<Contact['interactions']>[number];
  const byPerson = new Map<string, { person: MeetingPerson; interactions: Interaction[] }>();
  // Newest first, so the per-person cap keeps the most recent meetings.
  const ordered = [...meetings].sort((a, b) => time(b.start) - time(a.start));
  for (const meeting of ordered) {
    for (const person of meeting.people) {
      const entry = byPerson.get(person.email) ?? { person, interactions: [] };
      if (!entry.person.name && person.name) entry.person = person;
      if (entry.interactions.length < MAX_MEETINGS_PER_PERSON_PER_PAGE) {
        const others = meeting.people.map(p => p.email).filter(email => email !== person.email);
        entry.interactions.push({
          date: meeting.start,
          channel: 'meeting',
          type: meeting.organizedByMe ? 'sent' : 'received',
          subject: meeting.title,
          ...(others.length > 0 ? { participants: others } : {}),
          ...(meeting.location ? { location: meeting.location } : {}),
        });
      }
      byPerson.set(person.email, entry);
    }
  }
  return Array.from(byPerson.values()).map(({ person, interactions }) => ({
    id: person.email,
    name: person.name || person.email,
    email: person.email,
    lastContacted: interactions[0].date,
    sentDates: [],
    interactions,
    provider,
  }));
}

/**
 * The meetings ahead, for the prep view: the same rules as the sync, but
 * nothing thinned and nothing dropped for being in the future. Includes
 * meetings that ended within the last day, so a note can still be typed
 * while it is fresh. Soonest first, capped.
 */
export function upcomingMeetings(
  events: CalendarEvent[],
  { userEmail, now = Date.now(), limit = MAX_UPCOMING }: { userEmail: string; now?: number; limit?: number }
): Meeting[] {
  const seen = new Set<string>();
  const meetings: Meeting[] = [];
  const floor = now - JUST_ENDED_HOURS * 60 * 60 * 1000;
  const ceiling = now + UPCOMING_DAYS * DAY_MS;
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    const meeting = asMeeting(event, userEmail);
    if (!meeting || time(meeting.end) < floor || time(meeting.start) > ceiling) continue;
    meetings.push(meeting);
  }
  return meetings.sort((a, b) => time(a.start) - time(b.start)).slice(0, limit);
}

/** The window the upcoming route reads: the last day, and ahead far enough for trips. */
export function tripWindow(now = Date.now()): { from: number; to: number } {
  return { from: now - JUST_ENDED_HOURS * 60 * 60 * 1000, to: now + TRIP_HORIZON_DAYS * DAY_MS };
}

/** The window every visit re-reads: the last week, so a meeting is a touch by the next morning. */
export function recentWindow(now = Date.now()): { from: number; to: number } {
  return { from: now - RECENT_DAYS * DAY_MS, to: now };
}

/**
 * The next page of the walk into the past: thirty days ending where the
 * last page began (or now, before any page), never reaching past the
 * horizon. Null once the walk is done.
 */
export function calendarWindow(cursor: SyncCursor | null, now = Date.now()): { from: number; to: number } | null {
  if (cursor?.done) return null;
  const horizon = now - CALENDAR_HORIZON_DAYS * DAY_MS;
  const to = cursor?.beforeTime ? time(cursor.beforeTime) : now;
  if (Number.isNaN(to) || to <= horizon) return null;
  return { from: Math.max(horizon, to - CALENDAR_PAGE_DAYS * DAY_MS), to };
}

/** Where the walk stands after a page: it begins where this page began, and is done at the horizon. */
export function advanceCalendarCursor(
  previous: SyncCursor,
  window: { from: number; to: number },
  meetings: number,
  now = Date.now()
): SyncCursor {
  const horizon = now - CALENDAR_HORIZON_DAYS * DAY_MS;
  return {
    beforeTime: new Date(window.from).toISOString(),
    pages: previous.pages + 1,
    messages: previous.messages + meetings,
    done: window.from <= horizon,
  };
}
