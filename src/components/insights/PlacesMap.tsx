'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Contact } from '@/types';
import GroupMembers from '@/components/insights/GroupMembers';
import { usePlaces } from '@/hooks/usePlaces';
import { cityCounts, METRO_KM, samePlace, type Place } from '@/utils/geo';

type Outline = typeof import('@/lib/places/landOutline');

interface Props {
  contacts: Contact[];
  onGroupCreate: (name: string, members: Set<string>) => void;
}

/** Cities named on the map, most people first; a label is skipped when it would sit on another. */
const LABELS = 8;
const LABEL_DX = 70;
const LABEL_DY = 13;
const DOT_MIN = 3;
const DOT_MAX = 12;

/**
 * Where you know people: one dot per metro, sized by how many, on a land
 * outline. Tap a dot for the people there, and make them a group in one
 * tap. The places are the same ones travel mode reads: where you met,
 * meeting locations, place columns, notes. The outline loads with the
 * view, not with the page.
 */
export default function PlacesMap({ contacts, onGroupCreate }: Props) {
  const { places, home } = usePlaces(contacts);
  const [outline, setOutline] = useState<Outline | null>(null);
  const [selected, setSelected] = useState<Place | null>(null);
  const cities = useMemo(() => cityCounts(places), [places]);

  useEffect(() => {
    if (cities.length === 0 || outline) return;
    let on = true;
    import('@/lib/places/landOutline').then(module => {
      if (on) setOutline(module);
    });
    return () => {
      on = false;
    };
  }, [cities.length, outline]);

  const labelled = useMemo(() => {
    if (!outline) return [];
    const taken: { x: number; y: number }[] = [];
    const out: { x: number; y: number; text: string }[] = [];
    for (const city of cities) {
      if (out.length >= LABELS) break;
      const { x, y } = outline.projectPoint(city.place.lon, city.place.lat);
      if (taken.some(t => Math.abs(t.x - x) < LABEL_DX && Math.abs(t.y - y) < LABEL_DY)) continue;
      taken.push({ x, y });
      out.push({ x, y, text: city.place.city });
    }
    return out;
  }, [cities, outline]);

  if (cities.length === 0) return null;
  const placed = places.size;
  const total = contacts.filter(c => !c.isSpam).length;
  const most = cities[0].count;
  const chosen = selected ? cities.find(c => samePlace(c.place, selected)) ?? null : null;

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-[#1E1E3F]">Where you know people</h3>
        <p className="text-sm text-gray-500">
          {placed} of {total} {total === 1 ? 'person' : 'people'} placed, in {cities.length} {cities.length === 1 ? 'city' : 'cities'}. Tap a dot for the people there.
          {home ? ` Home is ${home.city}.` : ''}
        </p>
      </div>
      <div className="bg-white rounded-xl border border-gray-200 p-2">
        {outline ? (
          <svg
            viewBox={`0 0 ${outline.MAP_WIDTH} ${outline.MAP_HEIGHT}`}
            className="w-full h-auto"
            role="img"
            aria-label={`Map of the ${cities.length} cities where you know people`}
          >
            <path d={outline.LAND_PATH} fill="#ECECFA" stroke="#D6D6F2" strokeWidth={0.6} />
            {home && (() => {
              const { x, y } = outline.projectPoint(home.lon, home.lat);
              return <circle cx={x} cy={y} r={DOT_MAX + 4} fill="none" stroke="#1E1E3F" strokeWidth={0.8} strokeDasharray="2 2" opacity={0.6}>
                <title>Home: {home.label}</title>
              </circle>;
            })()}
            {cities.map(city => {
              const { x, y } = outline.projectPoint(city.place.lon, city.place.lat);
              const r = DOT_MIN + (DOT_MAX - DOT_MIN) * Math.sqrt(city.count / most);
              const active = selected ? samePlace(selected, city.place) : false;
              return (
                <g
                  key={`${city.place.city}|${city.place.cc}|${city.place.admin1}`}
                  onClick={() => setSelected(active ? null : city.place)}
                  className="cursor-pointer"
                  role="button"
                  aria-label={`${city.place.label}: ${city.count} ${city.count === 1 ? 'person' : 'people'}`}
                >
                  <circle cx={x} cy={y} r={r} fill="#1E1E3F" fillOpacity={active ? 1 : 0.65} stroke="#fff" strokeWidth={1} />
                  <title>{city.place.label}: {city.count} {city.count === 1 ? 'person' : 'people'}</title>
                </g>
              );
            })}
            {labelled.map(label => (
              <text key={label.text} x={label.x + DOT_MAX + 2} y={label.y + 4} fontSize={11} fill="#1E1E3F" className="pointer-events-none select-none">
                {label.text}
              </text>
            ))}
          </svg>
        ) : (
          <div className="h-48 rounded-lg bg-gray-50 animate-pulse" aria-hidden="true" />
        )}
      </div>
      {chosen && (
        <GroupMembers
          title={chosen.place.city}
          members={new Set(chosen.emails)}
          contacts={contacts}
          description={`${chosen.count} ${chosen.count === 1 ? 'person' : 'people'} within ${METRO_KM} km of ${chosen.place.label}`}
          onCreateGroup={onGroupCreate}
        />
      )}
      <p className="text-xs text-gray-400">
        One dot per metro: people within {METRO_KM} km share it. Places come from where you met people, meeting locations, place columns and notes.
        City data: GeoNames (CC BY 4.0). Outline: Natural Earth, via world-atlas.
      </p>
    </div>
  );
}
