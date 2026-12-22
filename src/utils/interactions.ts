import type { Contact } from '@/types';

type Interaction = NonNullable<Contact['interactions']>[number];

/** How many interactions a contact row keeps (the newest). A fuller history ends here, and the replay knows it. */
export const MAX_INTERACTIONS = 50;

/** Interactions that carry any text (a subject or a preview), newest first. */
export function textInteractions(contact: Contact): Interaction[] {
  return [...(contact.interactions ?? [])]
    .filter(i => i.date && (i.subject?.trim() || i.snippet?.trim()))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

/** Subjects of mail the user sent, newest first, at most n. A received subject is not something the user wrote, and a meeting title is not a subject line. */
export function sentSubjects(contact: Contact, n: number): Interaction[] {
  return [...(contact.interactions ?? [])]
    .filter(i => i.type !== 'received' && i.channel !== 'meeting' && i.subject?.trim())
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, n);
}

/** The newest meeting on record with this person (from the calendar or a logged touch), if any. */
export function lastMeeting(contact: Contact): Interaction | undefined {
  return [...(contact.interactions ?? [])]
    .filter(i => i.channel === 'meeting' && i.date)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
}

/** The newest subject line the user sent, trimmed, if any. */
export function lastSubject(contact: Contact): string | undefined {
  return sentSubjects(contact, 1)[0]?.subject?.trim();
}

/**
 * True when there is text the stored memory has not read: nothing stored
 * yet, or a message with text newer than the last read. Compared as dates,
 * because interaction dates are days while the read time is a timestamp.
 * The server decides for real (by source hash); this only spares a request
 * that could not change anything.
 */
export function memoryIsStale(contact: Contact): boolean {
  const newest = textInteractions(contact)[0];
  if (!newest) return false;
  if (!contact.memory) return true;
  const readAt = new Date(contact.memory.updatedAt).getTime();
  return Number.isNaN(readAt) || new Date(newest.date).getTime() > readAt;
}
