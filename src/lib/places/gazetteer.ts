import rows from './cities.json';
import type { Place } from '@/utils/geo';

/**
 * The gazetteer: 12,000 places with 50,000 or more people, from GeoNames
 * (CC BY 4.0), as scripts/build-gazetteer.py wrote them. Server only: the
 * data is half a megabyte and never leaves the API routes. Names are
 * matched after normalizing (case, accents, punctuation), so Zürich,
 * Zurich and ZURICH are one key; a short alias table adds endonyms and
 * nicknames (Wien, Firenze, Bombay, NYC).
 */

export interface City {
  name: string;
  cc: string;
  admin1: string;
  lat: number;
  lon: number;
  pop: number;
}

/** Case, accents and punctuation folded away: "São Paulo" and "sao-paulo" are one key. */
export function normalizePlace(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Aliases: what people write, the name GeoNames uses, and the country when
 * the name is shared. An alias in capitals only counts when written in
 * capitals (LA is a city; "la" is an article).
 */
const ALIASES: [alias: string, name: string, cc?: string][] = [
  ['NYC', 'New York City'], ['New York', 'New York City'], ['Big Apple', 'New York City'],
  ['SF', 'San Francisco', 'US'], ['San Fran', 'San Francisco', 'US'], ['Bay Area', 'San Francisco', 'US'], ['The Bay', 'San Francisco', 'US'],
  ['Silicon Valley', 'San Jose', 'US'],
  ['LA', 'Los Angeles', 'US'],
  ['DC', 'Washington', 'US'], ['Washington DC', 'Washington', 'US'], ['Washington D C', 'Washington', 'US'], ['District of Columbia', 'Washington', 'US'],
  ['Philly', 'Philadelphia', 'US'], ['Vegas', 'Las Vegas', 'US'], ['NOLA', 'New Orleans', 'US'],
  ['HK', 'Hong Kong'], ['KL', 'Kuala Lumpur'], ['CDMX', 'Mexico City'], ['Mexico DF', 'Mexico City'], ['Ciudad de Mexico', 'Mexico City'],
  ['Joburg', 'Johannesburg'], ['Jozi', 'Johannesburg'],
  ['Wien', 'Vienna', 'AT'], ['Munchen', 'Munich'], ['Muenchen', 'Munich'], ['Koln', 'Cologne'], ['Koeln', 'Cologne'], ['Cologne', 'Köln'],
  ['Nurnberg', 'Nuremberg'], ['Nuernberg', 'Nuremberg'], ['Hanover', 'Hannover', 'DE'], ['Frankfurt', 'Frankfurt am Main'], ['Duesseldorf', 'Düsseldorf'],
  ['Firenze', 'Florence', 'IT'], ['Roma', 'Rome', 'IT'], ['Milano', 'Milan'], ['Venezia', 'Venice', 'IT'], ['Napoli', 'Naples', 'IT'], ['Torino', 'Turin'], ['Genova', 'Genoa'],
  ['Lisboa', 'Lisbon'], ['Seville', 'Sevilla'], ['Praha', 'Prague'], ['Warszawa', 'Warsaw'], ['Lodz', 'Łódź'], ['Krakow', 'Kraków'],
  ['Moskva', 'Moscow', 'RU'], ['St Petersburg', 'Saint Petersburg', 'RU'], ['Kiev', 'Kyiv'], ['Bucuresti', 'Bucharest'], ['Athina', 'Athens', 'GR'],
  ['Geneve', 'Geneva', 'CH'], ['Bruxelles', 'Brussels'], ['Brussel', 'Brussels'], ['Antwerpen', 'Antwerp'], ['Den Haag', 'The Hague'], ['s Gravenhage', 'The Hague'],
  ['Kobenhavn', 'Copenhagen'], ['Goteborg', 'Gothenburg'], ['Helsingfors', 'Helsinki'],
  ['Bombay', 'Mumbai'], ['Bangalore', 'Bengaluru'], ['Calcutta', 'Kolkata'], ['Madras', 'Chennai'], ['Poona', 'Pune'],
  ['Peking', 'Beijing'], ['Canton', 'Guangzhou'], ['Nanking', 'Nanjing'], ['Saigon', 'Ho Chi Minh City'], ['HCMC', 'Ho Chi Minh City'], ['Rangoon', 'Yangon'], ['Pusan', 'Busan'],
  ['Tel Aviv Yafo', 'Tel Aviv'],
];

/**
 * Names that are words first and cities second. They count only with a
 * state or country after them ("Nice, France"; "Mobile, AL").
 */
const STOPLIST = new Set(
  [
    'nice', 'reading', 'mobile', 'orange', 'bath', 'independence', 'normal', 'union', 'industry', 'split', 'most', 'deal', 'hope',
    'sale', 'male', 'man', 'san', 'santa', 'bend', 'tours', 'nancy', 'mesa', 'paradise', 'surprise', 'enterprise', 'mission', 'temple',
    'angers', 'of', 'the', 'and', 'new', 'old', 'east', 'west', 'north', 'south', 'central', 'city', 'port', 'lake', 'bay', 'mount',
    'spring', 'springs', 'valley', 'hill', 'hills', 'park', 'grove', 'green', 'rock', 'river', 'beach', 'fort', 'grand', 'little', 'big',
    'college', 'university', 'commerce', 'liberty', 'victory', 'home', 'office', 'remote', 'online', 'call', 'meet', 'zoom', 'teams',
  ].map(normalizePlace)
);

export interface Gazetteer {
  cities: City[];
  /** Normalized name or alias → cities, most populous first. */
  byKey: Map<string, City[]>;
  /** Keys that must be written in capitals (NYC, SF, LA, DC, HK, KL). */
  upperOnly: Set<string>;
  /** Longest key, in words. */
  maxWords: number;
}

let built: Gazetteer | null = null;

export function gazetteer(): Gazetteer {
  if (built) return built;
  const cities: City[] = (rows as (string | number)[][]).map(r => ({
    name: String(r[0]),
    cc: String(r[1]),
    admin1: String(r[2]),
    lat: Number(r[3]),
    lon: Number(r[4]),
    pop: Number(r[5]),
  }));
  const byKey = new Map<string, City[]>();
  let maxWords = 1;
  const add = (key: string, city: City) => {
    const list = byKey.get(key);
    if (list) {
      if (!list.includes(city)) list.push(city);
    } else byKey.set(key, [city]);
    maxWords = Math.max(maxWords, key.split(' ').length);
  };
  for (const city of cities) add(normalizePlace(city.name), city);
  const upperOnly = new Set<string>();
  for (const [alias, name, cc] of ALIASES) {
    const targets = (byKey.get(normalizePlace(name)) ?? []).filter(c => !cc || c.cc === cc);
    if (targets.length === 0) continue;
    const key = normalizePlace(alias);
    add(key, targets[0]);
    if (alias === alias.toUpperCase() && alias.length <= 4) upperOnly.add(key);
  }
  for (const list of byKey.values()) list.sort((a, b) => b.pop - a.pop);
  built = { cities, byKey, upperOnly, maxWords };
  return built;
}

export function isStopword(key: string): boolean {
  return STOPLIST.has(key);
}

const regionNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

export function countryName(cc: string): string {
  try {
    return regionNames?.of(cc) ?? cc;
  } catch {
    return cc;
  }
}

/** "Berlin, Germany"; "Portland, OR, United States"; a city-state (Singapore, Hong Kong) is its own name. */
export function placeLabel(city: City): string {
  const country = countryName(city.cc);
  if (country === city.name || country.startsWith(`${city.name} `)) return city.name;
  if (city.cc === 'US' && /^[A-Z]{2}$/.test(city.admin1)) return `${city.name}, ${city.admin1}, ${country}`;
  return `${city.name}, ${country}`;
}

export function toPlace(city: City): Place {
  return { city: city.name, cc: city.cc, admin1: city.admin1, lat: city.lat, lon: city.lon, label: placeLabel(city) };
}

/**
 * Cities for a typed query: an exact name or alias first, then names that
 * start with it, most populous first. For the "where will you be" box.
 */
export function lookupCities(query: string, limit = 6): City[] {
  const key = normalizePlace(query);
  if (key.length < 2) return [];
  const { byKey } = gazetteer();
  const exact = byKey.get(key) ?? [];
  const seen = new Set<City>(exact);
  const prefixed: City[] = [];
  for (const [k, list] of byKey) {
    if (k.startsWith(key) && k !== key) for (const city of list) if (!seen.has(city)) { seen.add(city); prefixed.push(city); }
  }
  prefixed.sort((a, b) => b.pop - a.pop);
  return [...exact, ...prefixed].slice(0, limit);
}
