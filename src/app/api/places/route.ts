import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { rateLimit } from '@/lib/rateLimit';
import { lookupCities, toPlace } from '@/lib/places/gazetteer';
import { resolveContactPlaces } from '@/lib/places/recognize';
import type { ContactPlaceInput } from '@/utils/geo';

const MAX_CONTACTS = 3000;
const MAX_FIELDS = 8;
const MAX_FIELD_CHARS = 200;
const MAX_MEETINGS = 12;
const MAX_NOTES_CHARS = 600;
const MAX_QUERY_CHARS = 60;
const MAX_TIME_CHARS = 40;

/**
 * Places, read on the server because the gazetteer is half a megabyte.
 * GET /api/places?q=ber: cities for the "where will you be" box.
 * POST /api/places { contacts: { [id]: { fields, metAt, meetings, notes } } }:
 * each contact's place, from the texts the client sends (nothing is
 * stored), and the user's home city read from where their meetings are.
 */
export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const owner = session.user.email.toLowerCase();
  const limited = rateLimit(`places-lookup:${owner}`, { limit: 60, windowMs: 60_000 });
  if (!limited.ok) return NextResponse.json({ error: 'Too many requests, slow down' }, { status: 429 });

  const query = (new URL(request.url).searchParams.get('q') ?? '').slice(0, MAX_QUERY_CHARS);
  const response = NextResponse.json({ cities: lookupCities(query).map(toPlace) });
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

function strings(value: unknown, max: number, chars: number): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, max).map(v => v.slice(0, chars));
  return out.length ? out : undefined;
}

function text(value: unknown, chars: number): string | undefined {
  return typeof value === 'string' && value.trim() ? value.slice(0, chars) : undefined;
}

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const owner = session.user.email.toLowerCase();
  const limited = rateLimit(`places-resolve:${owner}`, { limit: 20, windowMs: 60_000 });
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many requests, slow down' }, { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } });
  }

  try {
    const body = await request.json().catch(() => null);
    const raw = body && typeof body === 'object' ? (body as { contacts?: unknown }).contacts : null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return NextResponse.json({ error: 'Invalid request data' }, { status: 400 });
    }
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length > MAX_CONTACTS) return NextResponse.json({ error: 'Too many contacts in one request' }, { status: 400 });

    const inputs: Record<string, ContactPlaceInput> = {};
    for (const [id, value] of entries) {
      if (!value || typeof value !== 'object' || id.length > 320) continue;
      const v = value as Record<string, unknown>;
      inputs[id] = {
        fields: strings(v.fields, MAX_FIELDS, MAX_FIELD_CHARS),
        metAt: text(v.metAt, MAX_FIELD_CHARS),
        meetings: strings(v.meetings, MAX_MEETINGS, MAX_FIELD_CHARS),
        meetingTimes: strings(v.meetingTimes, MAX_MEETINGS, MAX_TIME_CHARS),
        notes: text(v.notes, MAX_NOTES_CHARS),
      };
    }
    const response = NextResponse.json(resolveContactPlaces(inputs));
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    console.error('Place resolution failed:', error);
    return NextResponse.json({ error: 'Failed to read places' }, { status: 500 });
  }
}
