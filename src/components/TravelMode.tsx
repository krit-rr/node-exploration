'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import type { Contact } from '@/types';
import { lookupPlaces, usePlaces } from '@/hooks/usePlaces';
import { useUpcomingMeetings } from '@/hooks/useCalendar';
import { cityCounts, METRO_KM, peopleNear, samePlace, tripsAway, type ContactPlace, type Place, type Trip } from '@/utils/geo';
import { assessCadence, cadenceStatus, isGoingCold, isPriorityContact } from '@/utils/reconnect';
import { composeLabel, composeOpensInBrowser, composeUrl } from '@/utils/compose';
import { firstName } from '@/utils/draft';
import { safeFormatDate } from '@/utils/dates';

const SHOW = 8;
const SUGGEST = 4;
const LOOKUP_DELAY_MS = 250;

interface Props {
  contacts: Contact[];
  priorityEmails: Set<string>;
  onGroupCreate: (name: string, members: Set<string>) => void;
}

/** "Met at SF Climate Summit", "You meet in Berlin Mitte", "Your note: based in Berlin". */
function evidenceLine(placed: ContactPlace): string {
  switch (placed.source) {
    case 'field': return `Listed as ${placed.evidence}`;
    case 'metAt': return `Met at ${placed.evidence}`;
    case 'meeting': return `You meet at ${placed.evidence}`;
    case 'notes': return `Your note mentions ${placed.evidence}`;
  }
}

function tripDates(trip: Trip): string {
  const from = safeFormatDate(trip.from, 'MMM d', '');
  const to = safeFormatDate(trip.to, 'MMM d', '');
  if (!from) return '';
  return from === to || !to ? from : `${from} to ${to}`;
}

/** The note: where you will be, when, one question. */
function tripNote(to: string, city: string, when: string, from: string): { subject: string; body: string } {
  const there = when ? `from ${when}` : 'soon';
  return {
    subject: when ? `In ${city} ${when}` : `In ${city} soon`,
    body: [`Hi ${firstName(to, 'there')},`, '', `I will be in ${city} ${there} and would love to catch up in person if you are around. Coffee, or a walk?`, '', from].join('\n'),
  };
}

/**
 * Travel mode: say where you will be and everyone you know there appears,
 * with the line that says where that knowledge came from, their rhythm,
 * and a note ready to send. Trips come from the calendar when it is
 * connected: an all-day "Berlin", a meeting with an address, "Lunch in
 * Austin". The soonest one is picked for you.
 */
export default function TravelMode({ contacts, priorityEmails, onGroupCreate }: Props) {
  const { data: session } = useSession();
  const provider = session?.provider;
  const me = firstName(session?.user?.name ?? '', '');
  const connected = (provider === 'google' || provider === 'microsoft-entra-id') && Boolean(session?.calendar);
  const { places, home, isLoading, empty } = usePlaces(contacts);
  const upcoming = useUpcomingMeetings(connected);
  const trips = useMemo(() => tripsAway(upcoming.data?.trips ?? [], home), [upcoming.data, home]);

  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Place[]>([]);
  const [selected, setSelected] = useState<Place | null>(null);
  const [showAll, setShowAll] = useState(false);

  // The soonest trip is the default destination, once.
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || selected || trips.length === 0) return;
    preselected.current = true;
    setSelected(trips[0].place);
  }, [trips, selected]);

  // Cities for what is typed, after a pause.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setOptions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      lookupPlaces(q).then(cities => {
        if (!cancelled) setOptions(cities);
      });
    }, LOOKUP_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const byEmail = useMemo(() => new Map(contacts.map(c => [c.email.toLowerCase(), c])), [contacts]);
  const assessments = useMemo(() => assessCadence(contacts), [contacts]);
  const suggestions = useMemo(() => cityCounts(places).slice(0, SUGGEST), [places]);
  const trip = selected ? trips.find(t => samePlace(t.place, selected)) ?? null : null;

  const results = useMemo(() => {
    if (!selected) return [];
    return peopleNear(places, selected)
      .map(({ email, placed, km }) => ({ email, placed, km, contact: byEmail.get(email) }))
      .filter((r): r is typeof r & { contact: Contact } => Boolean(r.contact))
      .map(r => {
        const assessment = assessments.get(r.email);
        return { ...r, assessment, priority: isPriorityContact(r.contact, priorityEmails), goingCold: assessment ? isGoingCold(assessment) : false };
      })
      .sort((a, b) => Number(b.priority) - Number(a.priority) || Number(b.goingCold) - Number(a.goingCold) || a.km - b.km || a.contact.name.localeCompare(b.contact.name));
  }, [selected, places, byEmail, assessments, priorityEmails]);

  if (contacts.length === 0) return null;

  const choose = (place: Place) => {
    setSelected(place);
    setQuery('');
    setOptions([]);
    setShowAll(false);
  };
  const visible = showAll ? results : results.slice(0, SHOW);
  const when = trip ? tripDates(trip) : '';
  const newTab = composeOpensInBrowser(provider) ? '_blank' : undefined;

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="mb-3">
        <h2 className="text-base font-semibold text-[#1E1E3F]">Travel mode</h2>
        <p className="text-sm text-gray-500">
          Say where you will be and everyone you know there appears, with a note ready to send.
          {home ? ` Home is ${home.city}, read from where your meetings are.` : ''}
        </p>
      </div>

      {empty && !isLoading && trips.length === 0 ? (
        <p className="text-sm text-gray-500">
          Nothing on record says where anyone is yet. Node reads places from where you met people, meeting locations, a City or
          Location column, and notes like &quot;based in Berlin&quot;.
        </p>
      ) : (
        <>
          <div className="relative max-w-md">
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && options[0]) choose(options[0]);
                if (e.key === 'Escape') setOptions([]);
              }}
              placeholder="Where will you be?"
              aria-label="Where will you be?"
              className="w-full text-sm px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E1E3F]/20 focus:border-[#1E1E3F]"
            />
            {options.length > 0 && (
              <ul className="absolute z-10 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-md overflow-hidden">
                {options.map(place => (
                  <li key={`${place.city}|${place.cc}|${place.admin1}`}>
                    <button onClick={() => choose(place)} className="w-full text-left text-sm px-3 py-1.5 hover:bg-[#F4F4FF] text-[#1E1E3F]">
                      {place.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {(trips.length > 0 || suggestions.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {trips.map(t => (
                <button
                  key={`trip-${t.place.city}|${t.place.cc}|${t.place.admin1}`}
                  onClick={() => choose(t.place)}
                  className={`text-xs px-2 py-1 rounded-md border transition-colors ${selected && samePlace(selected, t.place) ? 'border-[#1E1E3F] bg-[#1E1E3F] text-white' : 'border-gray-200 text-[#1E1E3F] hover:bg-gray-50'}`}
                  title={`${t.count} ${t.count === 1 ? 'event' : 'events'} on your calendar place you there`}
                >
                  {t.place.city}, {tripDates(t)}
                </button>
              ))}
              {trips.length > 0 && suggestions.length > 0 && <span className="text-xs text-gray-300">|</span>}
              {suggestions.map(s => (
                <button
                  key={`city-${s.place.city}|${s.place.cc}|${s.place.admin1}`}
                  onClick={() => choose(s.place)}
                  className={`text-xs px-2 py-1 rounded-md border transition-colors ${selected && samePlace(selected, s.place) ? 'border-[#1E1E3F] bg-[#1E1E3F] text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                  title={`${s.count} ${s.count === 1 ? 'person' : 'people'} you know ${s.count === 1 ? 'is' : 'are'} there`}
                >
                  {s.place.city} ({s.count})
                </button>
              ))}
            </div>
          )}

          {selected && (
            <div className="mt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                <p className="text-sm text-[#1E1E3F]">
                  <span className="font-medium">{results.length === 0 ? 'Nobody on record' : `${results.length} ${results.length === 1 ? 'person' : 'people'}`}</span>
                  {' '}within {METRO_KM} km of {selected.label}
                  {trip ? `, where you are ${when}` : ''}.
                </p>
                {results.length > 1 && (
                  <button
                    onClick={() => onGroupCreate(selected.city, new Set(results.map(r => r.email)))}
                    className="text-xs font-medium px-2 py-1 rounded-md border border-gray-200 text-[#1E1E3F] hover:bg-gray-50 transition-colors"
                  >
                    Make a group
                  </button>
                )}
              </div>
              {results.length > 0 && (
                <ul className="divide-y divide-gray-100">
                  {visible.map(r => {
                    const note = tripNote(r.contact.name, selected.city, when, me);
                    return (
                      <li key={r.email} className="py-2 flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#1E1E3F] truncate">
                            {r.contact.name}
                            {r.priority && <span className="ml-1 text-xs" title="Marked as mattering">&#10022;</span>}
                            {r.goingCold && <span className="ml-1.5 text-xs text-amber-700 font-normal">going cold</span>}
                          </p>
                          <p className="text-xs text-gray-500 truncate">
                            {r.contact.company ? `${r.contact.company}. ` : ''}
                            {evidenceLine(r.placed)}
                            {r.km >= 10 ? ` (${Math.round(r.km)} km away, in ${r.placed.place.city})` : ''}
                          </p>
                          {r.assessment && <p className="text-xs text-gray-400">{cadenceStatus(r.assessment)}</p>}
                        </div>
                        <a
                          href={composeUrl(provider, r.contact.email, note.subject, note.body)}
                          target={newTab}
                          rel="noreferrer"
                          className="text-xs font-medium px-2.5 py-1 rounded-md bg-[#1E1E3F] text-white hover:bg-[#2D2D5F] transition-colors flex-none"
                          title={`Open in ${composeLabel(provider)}`}
                        >
                          Say you are in town
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
              {results.length > SHOW && (
                <button onClick={() => setShowAll(v => !v)} className="text-xs text-[#1E1E3F] hover:underline mt-1">
                  {showAll ? 'Fewer' : `All ${results.length}`}
                </button>
              )}
            </div>
          )}
        </>
      )}
      <p className="text-xs text-gray-400 mt-3">
        Places come from where you met people, meeting locations, place columns and notes. City data: GeoNames (CC BY 4.0).
      </p>
    </div>
  );
}
