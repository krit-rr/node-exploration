'use client';

import { useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';
import type { Contact } from '@/types';
import { useUpcomingMeetings } from '@/hooks/useCalendar';
import { dayOf, meetingWhen, prepareMeetings, type GroupLike, type PreparedMeeting, type PreparedPerson } from '@/utils/meetingPrep';
import { firstName } from '@/utils/draft';

const SHOW = 4;
const MAX_FACTS = 4;
const MAX_NOTE = 500;

interface Props {
  contacts: Contact[];
  priorityEmails: Set<string>;
  groups: GroupLike[];
  /** A stranger from an invite was saved as a contact. */
  onContactAdded: (contact: Contact) => void;
  /** Notes were written onto these contacts; the page's copy should follow. */
  onContactsChanged: (contacts: Contact[]) => void;
}

/**
 * Before your next meeting: a person card per attendee, laid where the
 * meeting is, with everything Node knows about them in a few lines.
 * Strangers on the invite can be added in one tap, with the meeting as
 * where you met. A meeting that just ended takes a note while it is
 * fresh, written onto everyone who was there.
 */
export default function MeetingPrep({ contacts, priorityEmails, groups, onContactAdded, onContactsChanged }: Props) {
  const { data: session } = useSession();
  const provider = session?.provider;
  const connected = (provider === 'google' || provider === 'microsoft-entra-id') && Boolean(session?.calendar);
  const upcoming = useUpcomingMeetings(connected);
  const [showAll, setShowAll] = useState(false);

  const prepared = useMemo(
    () => prepareMeetings(upcoming.data?.meetings ?? [], contacts, { priorityEmails, groups }),
    [upcoming.data, contacts, priorityEmails, groups]
  );

  if (!connected || upcoming.isError || prepared.length === 0) return null;
  const visible = showAll ? prepared : prepared.slice(0, SHOW);

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#1E1E3F]">Before your next meeting</h2>
          <p className="text-sm text-gray-500">
            Everyone on the invite, with what you know about them: where you met, their rhythm, the last thing you traded, what they promised.
          </p>
        </div>
        {prepared.length > SHOW && (
          <button onClick={() => setShowAll(v => !v)} className="text-xs text-[#1E1E3F] hover:underline">
            {showAll ? 'Fewer' : `All ${prepared.length} meetings`}
          </button>
        )}
      </div>
      <div className="space-y-4">
        {visible.map(item => (
          <MeetingRow
            key={item.meeting.id}
            item={item}
            contacts={contacts}
            onContactAdded={onContactAdded}
            onContactsChanged={onContactsChanged}
          />
        ))}
      </div>
    </div>
  );
}

function MeetingRow({
  item,
  contacts,
  onContactAdded,
  onContactsChanged,
}: {
  item: PreparedMeeting;
  contacts: Contact[];
  onContactAdded: (contact: Contact) => void;
  onContactsChanged: (contacts: Contact[]) => void;
}) {
  const { meeting } = item;
  const when = meetingWhen(meeting);
  const strangers = item.people.length - item.known;
  return (
    <div className="border border-gray-100 rounded-lg p-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 mb-2">
        <span className="font-medium text-[#1E1E3F]">{meeting.title}</span>
        <span className="text-xs text-gray-500">{item.ended ? `Ended, ${when}` : when}</span>
        {meeting.location && <span className="text-xs text-gray-400 truncate max-w-[16rem]">{meeting.location}</span>}
        {strangers > 0 && (
          <span className="text-xs text-amber-700">{strangers === 1 ? '1 person new to you' : `${strangers} people new to you`}</span>
        )}
      </div>
      <div className="grid gap-2 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
        {item.people.map(person => (
          <PersonCard key={person.email} person={person} meeting={item} onAdded={onContactAdded} />
        ))}
      </div>
      {item.ended && item.known > 0 && (
        <AfterNote item={item} contacts={contacts} onSaved={onContactsChanged} />
      )}
    </div>
  );
}

function PersonCard({ person, meeting, onAdded }: { person: PreparedPerson; meeting: PreparedMeeting; onAdded: (contact: Contact) => void }) {
  const [adding, setAdding] = useState(false);
  const add = async () => {
    if (adding) return;
    setAdding(true);
    try {
      const metAt = `${meeting.meeting.title}${meeting.meeting.location ? `, ${meeting.meeting.location}` : ''}`.slice(0, 200);
      const response = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: person.name, email: person.email, metAt, tags: [] }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not add them');
      const { persisted: _p, ...contact } = data;
      onAdded(contact as Contact);
      toast.success(`${firstName(person.name, person.email)} added`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add them');
    } finally {
      setAdding(false);
    }
  };

  if (!person.contact) {
    return (
      <div className="rounded-md border border-dashed border-amber-200 bg-amber-50/40 px-3 py-2 flex items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[#1E1E3F] truncate">{person.name}</p>
          <p className="text-xs text-gray-500 truncate">{person.email}</p>
          <p className="text-xs text-amber-700">New to you</p>
        </div>
        <button
          onClick={add}
          disabled={adding}
          className="text-xs font-medium px-2 py-1 rounded-md border border-gray-200 text-[#1E1E3F] hover:bg-gray-50 transition-colors disabled:opacity-60 flex-none"
          title="Add as a contact, with this meeting as where you met"
        >
          {adding ? 'Adding' : 'Add'}
        </button>
      </div>
    );
  }

  const facts = person.facts.slice(0, MAX_FACTS);
  return (
    <div className="rounded-md border border-gray-100 px-3 py-2 min-w-0">
      <div className="flex items-baseline gap-1.5 min-w-0">
        <p className="text-sm font-medium text-[#1E1E3F] truncate">{person.name}</p>
        {person.priority && <span className="text-xs text-[#1E1E3F]" title="Marked as mattering: tagged key-contact or in a group">&#10022;</span>}
        {person.goingCold && <span className="text-xs text-amber-700" title="Past their usual rhythm">going cold</span>}
      </div>
      <p className="text-xs text-gray-500 truncate">{person.contact.company || person.contact.email}</p>
      {facts.length === 0 ? (
        <p className="text-xs text-gray-400 mt-1">On record, nothing more yet. Add a note after the meeting.</p>
      ) : (
        <ul className="mt-1 space-y-0.5">
          {facts.map(fact => (
            <li key={fact.key} className="text-xs text-gray-600" title={fact.title}>
              {fact.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One note for the meeting, written onto every known attendee's notes with the date and title. */
function AfterNote({ item, contacts, onSaved }: { item: PreparedMeeting; contacts: Contact[]; onSaved: (contacts: Contact[]) => void }) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const known = item.people.filter(p => p.contact);

  const save = async () => {
    const text = note.trim().slice(0, MAX_NOTE);
    if (!text || saving) return;
    setSaving(true);
    // The reader's own calendar day: an evening meeting is not tomorrow's.
    const day = dayOf(new Date(item.meeting.start).getTime());
    const line = `${day}, ${item.meeting.title}: ${text}`;
    const results = await Promise.allSettled(
      known.map(async person => {
        const contact = person.contact!;
        const notes = contact.notes?.trim() ? `${contact.notes.trimEnd()}\n\n${line}` : line;
        const response = await fetch(`/api/contacts/${encodeURIComponent(contact.email)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...contact, notes }),
        });
        if (!response.ok) throw new Error(String(response.status));
        return { email: contact.email.toLowerCase(), notes };
      })
    );
    const written = new Map(results.flatMap(r => (r.status === 'fulfilled' ? [[r.value.email, r.value.notes] as const] : [])));
    setSaving(false);
    if (written.size === 0) {
      toast.error('Could not save the note right now');
      return;
    }
    onSaved(contacts.map(c => (written.has(c.email.toLowerCase()) ? { ...c, notes: written.get(c.email.toLowerCase()) } : c)));
    setSaved(true);
    toast.success(written.size === known.length ? `Noted on ${written.size === 1 ? 'their' : `${written.size}`} ${written.size === 1 ? 'card' : 'cards'}` : `Noted on ${written.size} of ${known.length}`);
  };

  if (saved) return <p className="text-xs text-gray-400 mt-2">Noted. It shows on each of their cards from now on.</p>;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input
        value={note}
        onChange={e => setNote(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') save();
        }}
        maxLength={MAX_NOTE}
        placeholder="One line while it is fresh: what came up, what you said you would do"
        className="flex-1 min-w-[14rem] text-sm px-3 py-1.5 border border-gray-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1E1E3F]/20"
      />
      <button
        onClick={save}
        disabled={saving || !note.trim()}
        className="text-xs font-medium px-2.5 py-1.5 rounded-md bg-[#1E1E3F] text-white hover:bg-[#2D2D5F] transition-colors disabled:opacity-60"
      >
        {saving ? 'Saving' : `Note on ${known.length === 1 ? firstName(known[0].name, 'them') : `${known.length} people`}`}
      </button>
    </div>
  );
}
