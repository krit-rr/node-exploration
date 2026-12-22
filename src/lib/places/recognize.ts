import { gazetteer, isStopword, normalizePlace, toPlace, type City } from './gazetteer';
import type { ContactPlace, ContactPlaceInput, Place, PlaceSource, Trip } from '@/utils/geo';
import type { CalendarEvent } from '@/utils/meetings';

/**
 * Reading places out of text. Two modes, because the text tells you how
 * much to trust a capitalized word:
 *
 * - place: the text names a place by construction (where you met someone,
 *   a meeting's location, a "City" column). A gazetteer name is enough.
 * - prose: a note. A name counts only with a cue: "in", "based", "moved
 *   to" before it, "office" or "trip" after it, or a state or country
 *   after it. So "introduced by Austin" is a person and "based in Austin"
 *   is Texas.
 *
 * In both modes a name that is a common word first (Nice, Reading, Mobile)
 * needs a state or country after it, a short alias (SF, LA) must be in
 * capitals, and a name shared by several cities goes to the most populous
 * unless the state or country says otherwise, or the user's other places
 * point to a country where a smaller namesake lives (Cambridge for someone
 * whose contacts are in the United States is Massachusetts).
 */

export type PlaceMode = 'place' | 'prose';

export interface PlaceMatch {
  /** The chosen city; `candidates` holds every city with this name, most populous first. */
  city: City;
  candidates: City[];
  /** A state or country followed the name. */
  hinted: boolean;
  /** The words around it said it was a place. */
  cued: boolean;
  /** The matched text, as written. */
  text: string;
  start: number;
}

interface Token {
  word: string;
  raw: string;
  cap: boolean;
  upper: boolean;
}

const MAX_TEXT = 600;
/** A big city is recognizable in lower case in a place field ("berlin office"). */
const LOWERCASE_OK_POP = 300_000;
/** Prefer a namesake in the user's country when it is within this factor of the biggest. */
const HOME_COUNTRY_FACTOR = 3;
/** Meetings in one city before it counts as home. */
const HOME_MIN_MEETINGS = 3;

const CUE_BEFORE = new Set(['in', 'at', 'from', 'to', 'near', 'around', 'outside', 'visiting', 'visit', 'visited', 'trip', 'based', 'lives', 'living', 'moved', 'moving', 'relocated', 'relocating', 'flew', 'flying', 'fly', 'via', 'headquartered', 'located', 'hq', 'office', 'town', 'ex']);
const CUE_AFTER = new Set(['based', 'office', 'trip', 'hq', 'summit', 'conference', 'meetup', 'native']);

const US_STATES: [string, string][] = [
  ['Alabama', 'AL'], ['Alaska', 'AK'], ['Arizona', 'AZ'], ['Arkansas', 'AR'], ['California', 'CA'], ['Colorado', 'CO'], ['Connecticut', 'CT'], ['Delaware', 'DE'],
  ['Florida', 'FL'], ['Georgia', 'GA'], ['Hawaii', 'HI'], ['Idaho', 'ID'], ['Illinois', 'IL'], ['Indiana', 'IN'], ['Iowa', 'IA'], ['Kansas', 'KS'], ['Kentucky', 'KY'],
  ['Louisiana', 'LA'], ['Maine', 'ME'], ['Maryland', 'MD'], ['Massachusetts', 'MA'], ['Michigan', 'MI'], ['Minnesota', 'MN'], ['Mississippi', 'MS'], ['Missouri', 'MO'],
  ['Montana', 'MT'], ['Nebraska', 'NE'], ['Nevada', 'NV'], ['New Hampshire', 'NH'], ['New Jersey', 'NJ'], ['New Mexico', 'NM'], ['New York', 'NY'], ['North Carolina', 'NC'],
  ['North Dakota', 'ND'], ['Ohio', 'OH'], ['Oklahoma', 'OK'], ['Oregon', 'OR'], ['Pennsylvania', 'PA'], ['Rhode Island', 'RI'], ['South Carolina', 'SC'], ['South Dakota', 'SD'],
  ['Tennessee', 'TN'], ['Texas', 'TX'], ['Utah', 'UT'], ['Vermont', 'VT'], ['Virginia', 'VA'], ['Washington', 'WA'], ['West Virginia', 'WV'], ['Wisconsin', 'WI'], ['Wyoming', 'WY'],
];

const COUNTRIES: [string, string][] = [
  ['United States', 'US'], ['USA', 'US'], ['U S A', 'US'], ['U S', 'US'], ['America', 'US'],
  ['United Kingdom', 'GB'], ['UK', 'GB'], ['U K', 'GB'], ['Britain', 'GB'], ['Great Britain', 'GB'], ['England', 'GB'], ['Scotland', 'GB'], ['Wales', 'GB'], ['Northern Ireland', 'GB'],
  ['Germany', 'DE'], ['Deutschland', 'DE'], ['France', 'FR'], ['Spain', 'ES'], ['España', 'ES'], ['Italy', 'IT'], ['Italia', 'IT'], ['Portugal', 'PT'], ['Netherlands', 'NL'], ['Holland', 'NL'],
  ['Belgium', 'BE'], ['Switzerland', 'CH'], ['Austria', 'AT'], ['Österreich', 'AT'], ['Ireland', 'IE'], ['Denmark', 'DK'], ['Sweden', 'SE'], ['Norway', 'NO'], ['Finland', 'FI'],
  ['Poland', 'PL'], ['Czech Republic', 'CZ'], ['Czechia', 'CZ'], ['Hungary', 'HU'], ['Romania', 'RO'], ['Greece', 'GR'], ['Turkey', 'TR'], ['Türkiye', 'TR'], ['Ukraine', 'UA'], ['Russia', 'RU'],
  ['Canada', 'CA'], ['Mexico', 'MX'], ['México', 'MX'], ['Brazil', 'BR'], ['Brasil', 'BR'], ['Argentina', 'AR'], ['Chile', 'CL'], ['Colombia', 'CO'], ['Peru', 'PE'], ['Perú', 'PE'],
  ['China', 'CN'], ['Japan', 'JP'], ['South Korea', 'KR'], ['Korea', 'KR'], ['India', 'IN'], ['Singapore', 'SG'], ['Hong Kong', 'HK'], ['Taiwan', 'TW'], ['Indonesia', 'ID'],
  ['Thailand', 'TH'], ['Vietnam', 'VN'], ['Philippines', 'PH'], ['Malaysia', 'MY'], ['Pakistan', 'PK'], ['Bangladesh', 'BD'], ['Sri Lanka', 'LK'],
  ['Australia', 'AU'], ['New Zealand', 'NZ'], ['Israel', 'IL'], ['UAE', 'AE'], ['United Arab Emirates', 'AE'], ['Saudi Arabia', 'SA'], ['Qatar', 'QA'], ['Egypt', 'EG'],
  ['South Africa', 'ZA'], ['Nigeria', 'NG'], ['Kenya', 'KE'], ['Ghana', 'GH'], ['Morocco', 'MA'], ['Ethiopia', 'ET'],
];

interface Hint {
  cc?: string;
  admin1?: string;
}

/** Normalized text after a name → what it says about where the name is. Several readings when the text is shared (CA, Georgia). */
const HINTS = new Map<string, { readings: Hint[]; upperOnly: boolean }>();
function addHint(text: string, hint: Hint, upperOnly: boolean) {
  const key = normalizePlace(text);
  const entry = HINTS.get(key) ?? { readings: [], upperOnly };
  entry.readings.push(hint);
  entry.upperOnly = entry.upperOnly && upperOnly;
  HINTS.set(key, entry);
}
for (const [name, code] of US_STATES) {
  addHint(name, { cc: 'US', admin1: code }, false);
  addHint(code, { cc: 'US', admin1: code }, true);
}
for (const [name, cc] of COUNTRIES) addHint(name, { cc }, name.length <= 3);
// Two-letter country codes, in capitals only; they share text with US states (DE, IN, CA, LA, CO, MA, ME, MO, PA).
for (const cc of new Set(COUNTRIES.map(c => c[1]))) addHint(cc, { cc }, true);
const MAX_HINT_WORDS = 3;

function tokenize(text: string): Token[] {
  const stripped = text.slice(0, MAX_TEXT).normalize('NFKD').replace(/\p{M}+/gu, '');
  const tokens: Token[] = [];
  for (const m of stripped.matchAll(/\p{L}+|\p{N}+/gu)) {
    const raw = m[0];
    tokens.push({ word: raw.toLowerCase(), raw, cap: /^\p{Lu}/u.test(raw), upper: raw.length > 1 && raw === raw.toUpperCase() && /\p{L}/u.test(raw) });
  }
  return tokens;
}

/** The hint right after position `at`, and how many tokens it took. */
function hintAt(tokens: Token[], at: number): { readings: Hint[]; length: number } | null {
  for (let n = Math.min(MAX_HINT_WORDS, tokens.length - at); n >= 1; n--) {
    const slice = tokens.slice(at, at + n);
    const entry = HINTS.get(slice.map(t => t.word).join(' '));
    if (!entry) continue;
    if (entry.upperOnly && !slice.every(t => t.upper)) continue;
    // A full name is capitalized where it is a place ("texas" alone is noise).
    if (!entry.upperOnly && !slice[0].cap) continue;
    return { readings: entry.readings, length: n };
  }
  return null;
}

function fits(city: City, readings: Hint[]): boolean {
  return readings.some(h => (!h.cc || city.cc === h.cc) && (!h.admin1 || city.admin1 === h.admin1));
}

/** Every place named in the text, left to right, each with its reading of the words around it. */
export function recognizePlaces(text: string, mode: PlaceMode): PlaceMatch[] {
  const { byKey, upperOnly, maxWords } = gazetteer();
  const tokens = tokenize(text);
  const matches: PlaceMatch[] = [];
  let i = 0;
  while (i < tokens.length) {
    let advanced = false;
    for (let n = Math.min(maxWords, tokens.length - i); n >= 1 && !advanced; n--) {
      const slice = tokens.slice(i, i + n);
      const key = slice.map(t => t.word).join(' ');
      const list = byKey.get(key);
      if (!list) continue;
      if (upperOnly.has(key) && !slice.every(t => t.upper)) continue;

      const hint = hintAt(tokens, i + n);
      let candidates = list;
      if (hint) {
        candidates = list.filter(c => fits(c, hint.readings));
        if (candidates.length === 0) continue;
      }
      const stop = isStopword(key);
      if (stop && !hint) continue;
      const before = i > 0 ? tokens[i - 1].word : '';
      const after = tokens[i + n]?.word ?? '';
      const cued = Boolean(hint) || CUE_BEFORE.has(before) || CUE_AFTER.has(after);
      const cap = slice[0].cap;
      if (mode === 'prose' && (!cap || !cued)) continue;
      if (mode === 'place' && !cap && !hint && (candidates[0].pop < LOWERCASE_OK_POP || upperOnly.has(key))) continue;

      matches.push({ city: candidates[0], candidates, hinted: Boolean(hint), cued, text: slice.map(t => t.raw).join(' '), start: i });
      i += n + (hint?.length ?? 0);
      advanced = true;
    }
    if (!advanced) i++;
  }
  return matches;
}

/**
 * The one place a text is about. A name with a state or country after it
 * wins; then, in a place field, the biggest city named (an address names
 * the district and the city; "Berlin Mitte" is Berlin), in prose the
 * first name with a cue.
 */
export function bestPlace(text: string, mode: PlaceMode): PlaceMatch | null {
  const matches = recognizePlaces(text, mode);
  if (matches.length === 0) return null;
  const hinted = matches.filter(m => m.hinted);
  if (hinted.length > 0) return mode === 'place' ? hinted[hinted.length - 1] : hinted[0];
  if (mode === 'prose') return matches[0];
  return matches.reduce((best, m) => (m.city.pop > best.city.pop ? m : best), matches[0]);
}

interface Pick {
  match: PlaceMatch;
  source: PlaceSource;
  evidence: string;
}

const EVIDENCE_MAX = 80;
function clip(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > EVIDENCE_MAX ? `${t.slice(0, EVIDENCE_MAX - 3)}...` : t;
}

/** Among several meeting places, the one they meet you in most; newest breaks ties. */
function commonest(matches: PlaceMatch[]): PlaceMatch | null {
  const counts = new Map<City, { n: number; first: number }>();
  matches.forEach((m, idx) => {
    const entry = counts.get(m.city) ?? { n: 0, first: idx };
    entry.n++;
    counts.set(m.city, entry);
  });
  let best: PlaceMatch | null = null;
  let bestScore = -1;
  for (const m of matches) {
    const { n, first } = counts.get(m.city)!;
    const score = n * 1000 - first;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

function pickFor(input: ContactPlaceInput): Pick | null {
  for (const field of input.fields ?? []) {
    const match = bestPlace(field, 'place');
    if (match) return { match, source: 'field', evidence: clip(field) };
  }
  if (input.metAt) {
    const match = bestPlace(input.metAt, 'place');
    if (match) return { match, source: 'metAt', evidence: clip(input.metAt) };
  }
  const meetingMatches: { match: PlaceMatch; text: string }[] = [];
  for (const location of input.meetings ?? []) {
    const match = bestPlace(location, 'place');
    if (match) meetingMatches.push({ match, text: location });
  }
  if (meetingMatches.length > 0) {
    const chosen = commonest(meetingMatches.map(m => m.match))!;
    const text = meetingMatches.find(m => m.match === chosen)!.text;
    return { match: chosen, source: 'meeting', evidence: clip(text) };
  }
  if (input.notes) {
    const match = bestPlace(input.notes, 'prose');
    if (match) return { match, source: 'notes', evidence: clip(match.text) };
  }
  return null;
}

/** The country most of the sure placements are in, when there is a clear one. */
function homeCountry(picks: Pick[]): string | null {
  const votes = new Map<string, number>();
  for (const { match } of picks) {
    if (match.hinted || match.candidates.length === 1) votes.set(match.city.cc, (votes.get(match.city.cc) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestVotes = 1;
  for (const [cc, n] of votes) if (n > bestVotes) { best = cc; bestVotes = n; }
  return best;
}

/** A namesake in the home country, when it is not dwarfed by the biggest. */
function nearerHome(match: PlaceMatch, cc: string | null): City {
  if (!cc || match.hinted || match.candidates.length < 2 || match.city.cc === cc) return match.city;
  const local = match.candidates.find(c => c.cc === cc);
  return local && match.city.pop <= HOME_COUNTRY_FACTOR * local.pop ? local : match.city;
}

export interface ResolvedPlaces {
  places: Record<string, ContactPlace>;
  /** Where the user is: the city most of their meetings are in. */
  home: Place | null;
}

/**
 * Places for many contacts at once, so the user's other places can settle
 * a shared name, and home can be read from where the meetings are.
 */
export function resolveContactPlaces(inputs: Record<string, ContactPlaceInput>): ResolvedPlaces {
  const picks = new Map<string, Pick>();
  for (const [id, input] of Object.entries(inputs)) {
    const pick = pickFor(input);
    if (pick) picks.set(id, pick);
  }
  const cc = homeCountry(Array.from(picks.values()));
  const places: Record<string, ContactPlace> = {};
  for (const [id, pick] of picks) {
    places[id] = { place: toPlace(nearerHome(pick.match, cc)), source: pick.source, evidence: pick.evidence };
  }

  // Home: the city the user's meetings are in most often. The same
  // meeting sits on every attendee's record, so it is counted once, by
  // its time and place; a meeting with no time counts once per person.
  const meetingCounts = new Map<City, number>();
  const counted = new Set<string>();
  for (const [id, input] of Object.entries(inputs)) {
    (input.meetings ?? []).forEach((location, idx) => {
      const time = input.meetingTimes?.[idx];
      const key = `${time || id}|${normalizePlace(location)}`;
      if (counted.has(key)) return;
      counted.add(key);
      const match = bestPlace(location, 'place');
      if (!match) return;
      const city = nearerHome(match, cc);
      meetingCounts.set(city, (meetingCounts.get(city) ?? 0) + 1);
    });
  }
  let home: City | null = null;
  let homeCount = HOME_MIN_MEETINGS - 1;
  for (const [city, n] of meetingCounts) if (n > homeCount) { home = city; homeCount = n; }
  return { places, home: home ? toPlace(home) : null };
}

/**
 * Trips, from calendar events: a location in any event, the title of an
 * all-day event (people block travel as all-day "Berlin"), and a title
 * that reads like travel ("Lunch in Austin"). Grouped by city, soonest
 * first. Cancelled and declined events do not count, and nor does an
 * instance of a recurring series: a weekly "Berlin team sync" is a call,
 * not six weeks in Berlin.
 */
export function tripsFromEvents(events: CalendarEvent[]): Trip[] {
  const groups = new Map<City, { from: number; to: number; count: number }>();
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    if (event.cancelled || event.myResponse === 'declined' || event.seriesId) continue;
    const start = new Date(event.start).getTime();
    const end = new Date(event.end).getTime();
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    const match =
      (event.location ? bestPlace(event.location, 'place') : null) ??
      (event.title ? bestPlace(event.title, event.allDay ? 'place' : 'prose') : null);
    if (!match) continue;
    const group = groups.get(match.city) ?? { from: start, to: end, count: 0 };
    group.from = Math.min(group.from, start);
    group.to = Math.max(group.to, end);
    group.count++;
    groups.set(match.city, group);
  }
  return Array.from(groups.entries())
    .map(([city, g]) => ({ place: toPlace(city), from: new Date(g.from).toISOString(), to: new Date(g.to).toISOString(), count: g.count }))
    .sort((a, b) => new Date(a.from).getTime() - new Date(b.from).getTime());
}
