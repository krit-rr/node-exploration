#!/usr/bin/env python3
"""Build src/lib/places/cities.json from GeoNames.

Source: https://download.geonames.org/export/dump/cities15000.zip (every
populated place with 15,000 or more people), licensed CC BY 4.0 by
GeoNames (https://www.geonames.org). Node keeps the places with 50,000 or
more people, which is where contacts' cities, meeting places and notes
tend to point. Endonyms and nicknames (Wien, Firenze, Bombay, NYC) are a
short table in src/lib/places/gazetteer.ts, not in the data.

    curl -LO https://download.geonames.org/export/dump/cities15000.zip
    unzip cities15000.zip
    python3 -I scripts/build-gazetteer.py cities15000.txt src/lib/places/cities.json

Each row of the output is [name, country, admin1, lat, lon, population];
see src/lib/places/gazetteer.ts for how it is read.
"""
import json
import sys

MIN_POPULATION = 50_000


def main(src: str, dst: str) -> None:
    rows = []
    for line in open(src, encoding='utf-8'):
        p = line.rstrip('\n').split('\t')
        # geonameid name asciiname alternatenames lat lon fclass fcode cc cc2 admin1 ...
        if p[6] != 'P':
            continue
        population = int(p[14] or 0)
        if population < MIN_POPULATION:
            continue
        rows.append({
            'name': p[1], 'cc': p[8], 'admin1': p[10], 'lat': round(float(p[4]), 2), 'lon': round(float(p[5]), 2), 'pop': population,
        })
    rows.sort(key=lambda r: -r['pop'])

    out = [[r['name'], r['cc'], r['admin1'], r['lat'], r['lon'], r['pop']] for r in rows]
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(out)} cities', file=sys.stderr)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('usage: build-gazetteer.py cities15000.txt cities.json')
    main(sys.argv[1], sys.argv[2])
