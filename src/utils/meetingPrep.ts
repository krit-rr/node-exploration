import type { Contact } from '@/types';
import type { Meeting, MeetingPerson } from '@/utils/meetings';
import { assessCadence, cadenceStatus, isGoingCold, isPriorityContact, type CadenceAssessment } from '@/utils/reconnect';
import { computeOrbit, LAYER_NAMES, type OrbitLayer } from '@/utils/orbit';
import { lastMeeting, sentSubjects } from '@/utils/interactions';
import { cleanLine } from '@/utils/draft';
import { safeFormatDate } from '@/utils/dates';

/**
 * Just-in-time recall: the person card. Everything Node knows about an
 * attendee, as a few short lines, at the moment it is needed: before the
 * meeting rather than on a profile page. No model call; the facts are
 * the ones already on record.
 */

export interface PersonFact {
  key: 'where' | 'rhythm' | 'last' | 'loop' | 'change' | 'note' | 'group';
  text: string;
  /** A longer explanation for a hover, when the line is a summary. */
  title?: string;
}

export interface PreparedPerson {
  email: string;
  name: string;
  /** The contact on record, when this person is one. */
  contact?: Contact;
  /** Tagged key-contact, in a group, or placed in the inner orbit. */
  priority: boolean;
  goingCold: boolean;
  facts: PersonFact[];
}

export interface PreparedMeeting {
  meeting: Meeting;
  /** Known people first, then people new to the user. */
  people: PreparedPerson[];
  /** How many of the people are contacts already. */
  known: number;
  /** Already over (within the last day): the moment for a note, not a briefing. */
  ended: boolean;
}

export interface GroupLike {
  name: string;
  members: Iterable<string>;
}

const MAX_NOTE = 140;

/** "in your closest 5", "in your 15", "beyond your 150". */
export function ringText(layer: OrbitLayer): string {
  return layer === 5 ? 'beyond your 150' : `in your ${LAYER_NAMES[layer - 1]}`;
}

/**
 * The facts for one contact, most useful first: where you met and who
 * introduced them, the rhythm and ring, the last thing on record, the open
 * loop, what changed, your note, the groups they are in.
 */
export function personFacts(
  contact: Contact,
  {
    assessment,
    layer,
    groups = [],
  }: { assessment?: CadenceAssessment; layer?: OrbitLayer; groups?: GroupLike[] }
): PersonFact[] {
  const facts: PersonFact[] = [];
  const met = contact.metAt?.trim();
  const intro = contact.introducedBy?.trim();
  if (met && intro) facts.push({ key: 'where', text: `Met at ${cleanLine(met, 80)}, introduced by ${cleanLine(intro, 60)}` });
  else if (met) facts.push({ key: 'where', text: `Met at ${cleanLine(met, 80)}` });
  else if (intro) facts.push({ key: 'where', text: `Introduced by ${cleanLine(intro, 60)}` });

  if (assessment) {
    const ring = layer ? `, ${ringText(layer)}` : '';
    facts.push({
      key: 'rhythm',
      text: `${cadenceStatus(assessment)}${ring}`,
      title: assessment.cadence.source === 'pair'
        ? `This relationship's own rhythm, learned from ${assessment.cadence.gaps} past conversations`
        : 'Too little history with this person to know their own rhythm yet',
    });
  }

  const email = sentSubjects(contact, 1)[0];
  const meeting = lastMeeting(contact);
  const newest = meeting && (!email || new Date(meeting.date) >= new Date(email.date)) ? meeting : email;
  if (newest?.subject?.trim()) {
    const when = safeFormatDate(newest.date, 'MMM d', '');
    const label = newest.channel === 'meeting' ? 'Last met' : 'Last email';
    facts.push({ key: 'last', text: `${label}: "${cleanLine(newest.subject, 80)}"${when ? ` (${when})` : ''}` });
  }

  const loop = contact.memory?.openLoops[0];
  if (loop) {
    const when = safeFormatDate(loop.date, 'MMM d', '');
    facts.push({
      key: 'loop',
      text: `${loop.who === 'you' ? 'You promised' : 'They promised'}: ${cleanLine(loop.text, 100)}${when ? ` (${when})` : ''}`,
      title: 'Read from your emails',
    });
  }
  const change = contact.memory?.changes[0];
  if (change) facts.push({ key: 'change', text: `Since you last spoke: ${cleanLine(change.text, 100)}`, title: 'Read from your emails' });

  const note = contact.notes?.trim();
  if (note) facts.push({ key: 'note', text: `Your note: ${cleanLine(note, MAX_NOTE)}${note.length > MAX_NOTE ? '...' : ''}` });

  const address = contact.email.toLowerCase();
  const inGroups = groups
    .filter(g => Array.from(g.members).some(m => m.toLowerCase() === address))
    .map(g => g.name)
    .slice(0, 3);
  if (inGroups.length) facts.push({ key: 'group', text: `In your ${inGroups.length === 1 ? 'group' : 'groups'}: ${inGroups.join(', ')}` });

  return facts;
}

/** The contact for an address, under its own email or one merged into it. */
export function contactIndex(contacts: Contact[]): Map<string, Contact> {
  const index = new Map<string, Contact>();
  for (const contact of contacts) {
    index.set(contact.email.toLowerCase(), contact);
    for (const alt of contact.altEmails ?? []) if (!index.has(alt.toLowerCase())) index.set(alt.toLowerCase(), contact);
  }
  return index;
}

/**
 * Meetings with a card per attendee. The cadence and the orbit are
 * computed once for all contacts; each known person gets their facts,
 * and each unknown one is marked as new to the user.
 */
export function prepareMeetings(
  meetings: Meeting[],
  contacts: Contact[],
  { now = Date.now(), priorityEmails, groups = [] }: { now?: number; priorityEmails?: Set<string>; groups?: GroupLike[] } = {}
): PreparedMeeting[] {
  if (meetings.length === 0) return [];
  const index = contactIndex(contacts);
  const assessments = assessCadence(contacts, undefined, now);
  const layers = new Map<string, OrbitLayer>();
  for (const point of computeOrbit(contacts, { priorityEmails, now }).points) layers.set(point.email, point.layer);

  const prepare = (person: MeetingPerson): PreparedPerson => {
    const contact = index.get(person.email.toLowerCase());
    if (!contact) return { email: person.email, name: person.name || person.email, priority: false, goingCold: false, facts: [] };
    const key = contact.email.toLowerCase();
    const assessment = assessments.get(key);
    return {
      email: contact.email,
      name: contact.name || person.name || contact.email,
      contact,
      priority: isPriorityContact(contact, priorityEmails),
      goingCold: assessment ? isGoingCold(assessment) : false,
      facts: personFacts(contact, { assessment, layer: layers.get(key), groups }),
    };
  };

  return meetings.map(meeting => {
    const people = meeting.people.map(prepare).sort((a, b) => Number(Boolean(b.contact)) - Number(Boolean(a.contact)));
    return {
      meeting,
      people,
      known: people.filter(p => p.contact).length,
      ended: new Date(meeting.end).getTime() < now,
    };
  });
}

/** The calendar day of a moment, YYYY-MM-DD, in the given zone (else the runtime's). */
export function dayOf(t: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
}

/** A time zone the runtime knows, or undefined (the runtime's own). */
export function safeTimeZone(timeZone: string | undefined | null): string | undefined {
  if (!timeZone) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return undefined;
  }
}

/**
 * When the meeting is, for a person reading now: "Today, 2:00 PM",
 * "Tomorrow, 9:30 AM", "Tue, Dec 23, 2:00 PM", or the day alone for an
 * all-day event. In the given zone, else the runtime's.
 */
export function meetingWhen(meeting: Meeting, now = Date.now(), timeZone?: string): string {
  const zone = safeTimeZone(timeZone);
  const start = new Date(meeting.start).getTime();
  if (Number.isNaN(start)) return '';
  const day = dayOf(start, zone);
  const today = dayOf(now, zone);
  const tomorrow = dayOf(now + 24 * 60 * 60 * 1000, zone);
  const dayText = day === today
    ? 'Today'
    : day === tomorrow
      ? 'Tomorrow'
      : new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(start));
  if (meeting.allDay) return dayText;
  const timeText = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(start));
  return `${dayText}, ${timeText}`;
}
