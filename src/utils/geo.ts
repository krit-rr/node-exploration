import type { Contact } from '@/types';

/**
 * Places, client-safe: the types the places API answers with, what a
 * contact's place is read from, distance on the globe, and the "who is
 * near here" rule. The gazetteer itself stays on the server
 * (src/lib/places).
 */

export interface Place {
  /** The city's name as the gazetteer has it. */
  city: string;
  /** ISO 3166 country code. */
  cc: string;
  /** First-level division code: a US state, otherwise the source's code. */
  admin1: string;
  lat: number;
  lon: number;
  /** "Berlin, Germany", "Portland, OR, United States". */
  label: string;
}

export type PlaceSource = 'field' | 'metAt' | 'meeting' | 'notes';

/** Where a contact is, as far as the record says, and which line said it. */
export interface ContactPlace {
  place: Place;
  source: PlaceSource;
  /** The text the place was read from, clipped. */
  evidence: string;
}

/** What a contact's record says about where they are, in the order it is trusted. */
export interface ContactPlaceInput {
  /** Values of columns whose label says place: City, Location, Based in. */
  fields?: string[];
  metAt?: string | null;
  /** Locations of meetings with this person, newest first; a venue repeats when you met there again. */
  meetings?: string[];
  /** Start times of those meetings, same order, so one meeting with three people is counted once. */
  meetingTimes?: string[];
  notes?: string | null;
}

/** A column that holds a place, by its label. */
export const PLACE_LABEL = /\b(city|cities|location|located|based|where|place|lives|living|hometown|home\s*town|office|region|country|town|address)\b/i;

const MAX_FIELDS = 8;
const MAX_FIELD_CHARS = 200;
const MAX_MEETINGS = 12;
const MAX_NOTES_CHARS = 600;

/**
 * The texts a contact's place is read from. Spam-flagged contacts and
 * people with nothing to read are left out, so the request stays small.
 */
export function placeInputs(contacts: Contact[]): Record<string, ContactPlaceInput> {
  const inputs: Record<string, ContactPlaceInput> = {};
  for (const contact of contacts) {
    if (contact.isSpam) continue;
    const fields = (contact.customFields ?? [])
      .filter(f => PLACE_LABEL.test(f.label) && typeof f.value === 'string' && f.value.trim())
      .map(f => f.value.trim().slice(0, MAX_FIELD_CHARS))
      .slice(0, MAX_FIELDS);
    const seen = new Set<string>();
    const meetings: string[] = [];
    const meetingTimes: string[] = [];
    for (const i of contact.interactions ?? []) {
      const location = i.channel === 'meeting' && typeof i.location === 'string' ? i.location.trim().slice(0, MAX_FIELD_CHARS) : '';
      const time = typeof i.date === 'string' ? i.date : '';
      if (!location || seen.has(`${time}|${location}`)) continue;
      seen.add(`${time}|${location}`);
      meetings.push(location);
      meetingTimes.push(time);
      if (meetings.length >= MAX_MEETINGS) break;
    }
    const metAt = contact.metAt?.trim().slice(0, MAX_FIELD_CHARS) || undefined;
    const notes = contact.notes?.trim().slice(0, MAX_NOTES_CHARS) || undefined;
    if (fields.length === 0 && !metAt && meetings.length === 0 && !notes) continue;
    inputs[contact.email.toLowerCase()] = {
      ...(fields.length ? { fields } : {}),
      ...(metAt ? { metAt } : {}),
      ...(meetings.length ? { meetings, meetingTimes } : {}),
      ...(notes ? { notes } : {}),
    };
  }
  return inputs;
}

/** A stretch of calendar in one city, read from upcoming events. */
export interface Trip {
  place: Place;
  from: string;
  to: string;
  /** Events that placed the trip there. */
  count: number;
}

/** Same metro area, near enough to meet. */
export const METRO_KM = 80;

const EARTH_KM = 6371;

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function samePlace(a: Place, b: Place): boolean {
  return a.city === b.city && a.cc === b.cc && a.admin1 === b.admin1;
}

/** The people placed within reach of a city, nearest first. */
export function peopleNear(places: Map<string, ContactPlace>, center: { lat: number; lon: number }, km = METRO_KM): { email: string; placed: ContactPlace; km: number }[] {
  const out: { email: string; placed: ContactPlace; km: number }[] = [];
  for (const [email, placed] of places) {
    const d = distanceKm(placed.place, center);
    if (d <= km) out.push({ email, placed, km: d });
  }
  return out.sort((a, b) => a.km - b.km);
}

/** Cities where the user knows people, most first; a city is one dot even when people sit in its suburbs. */
export function cityCounts(places: Map<string, ContactPlace>, km = METRO_KM): { place: Place; count: number; emails: string[] }[] {
  const groups: { place: Place; count: number; emails: string[] }[] = [];
  // Most populous first, so the metro takes the big city's name.
  const ordered = Array.from(places.entries());
  for (const [email, placed] of ordered) {
    const near = groups.find(g => distanceKm(g.place, placed.place) <= km);
    if (near) {
      near.count++;
      near.emails.push(email);
    } else {
      groups.push({ place: placed.place, count: 1, emails: [email] });
    }
  }
  return groups.sort((a, b) => b.count - a.count || a.place.label.localeCompare(b.place.label));
}

/** Trips still ahead and away from home, soonest first. */
export function tripsAway(trips: Trip[], home: Place | null, now = Date.now(), km = METRO_KM): Trip[] {
  return trips
    .filter(t => new Date(t.to).getTime() >= now && (!home || distanceKm(t.place, home) > km))
    .sort((a, b) => new Date(a.from).getTime() - new Date(b.from).getTime());
}
