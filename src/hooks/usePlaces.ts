'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import type { Contact } from '@/types';
import { placeInputs, type ContactPlace, type Place } from '@/utils/geo';
import { hash } from '@/utils/orbit';

/**
 * Where the user's contacts are, read on the server from where they met,
 * meeting places, place columns and notes. Keyed by the texts themselves,
 * so the same records never ask twice and a changed note asks once.
 */
export interface PlacesResult {
  places: Map<string, ContactPlace>;
  home: Place | null;
  isLoading: boolean;
  /** Nothing on record said where anyone is. */
  empty: boolean;
}

const EMPTY = new Map<string, ContactPlace>();

export function usePlaces(contacts: Contact[]): PlacesResult {
  const { data: session } = useSession();
  const userEmail = session?.user?.email ?? null;
  const inputs = useMemo(() => placeInputs(contacts), [contacts]);
  const body = useMemo(() => JSON.stringify({ contacts: inputs }), [inputs]);
  const count = Object.keys(inputs).length;

  const query = useQuery({
    queryKey: ['places', userEmail, hash(body)],
    queryFn: async (): Promise<{ places: Record<string, ContactPlace>; home: Place | null }> => {
      const response = await fetch('/api/places', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      if (!response.ok) throw new Error(`Places request failed: ${response.status}`);
      const data = await response.json();
      return { places: data?.places && typeof data.places === 'object' ? data.places : {}, home: data?.home ?? null };
    },
    enabled: Boolean(userEmail) && count > 0,
    staleTime: Infinity,
    retry: false,
  });

  const places = useMemo(() => (query.data ? new Map(Object.entries(query.data.places)) : EMPTY), [query.data]);
  return {
    places,
    home: query.data?.home ?? null,
    isLoading: count > 0 && query.isLoading,
    empty: count === 0 || (Boolean(query.data) && places.size === 0),
  };
}

/** Cities for a typed query, from the gazetteer on the server. */
export async function lookupPlaces(query: string): Promise<Place[]> {
  const response = await fetch(`/api/places?q=${encodeURIComponent(query)}`).catch(() => null);
  if (!response?.ok) return [];
  const data = await response.json().catch(() => null);
  return Array.isArray(data?.cities) ? (data.cities as Place[]) : [];
}
