#!/usr/bin/env python3
"""Nightly: every course installed on players' PCs -> the real course, before anyone plays it.

Brian (7 Dec): "as we look at people's courses on their computers ... figure out what course it
really is referencing ... so if they try to play it later, we've updated our mapping". The crosswalk
(build_crosswalk.py) is built from Simulator Golf Tour's course list. On 7 Dec, 122 of the 705
GSPro courses in players' installed-course lists (public.gspro_library) weren't in it at all:
re-releases (farmlinks_hd), renamed copies (Big Met Fantasy) and courses SGT doesn't list
(BondHeadNorth, "The Club at Bond Head - North").

  1. Every GSPro key in players' lists, with its newest GSPro name and place.
  2. Keys a crosswalk row already has (gspro_keys or gspro_folder, any case) are done.
  3. A key whose GSPro name is exactly a crosswalk course's name, in the same place, joins that row.
  4. Any other key gets a row of its own (keys with the same name and place share one), with an id
     below zero, stable from the key. GSPro's location is looked up (Photon), then the golf courses
     around it (Overpass) and nearby courses by name (Photon) are matched the way the builder does,
     except that "matched" needs a strong name match (0.8): anything weaker is "review". No place
     from GSPro: "fictional". Place not found: left for the next run.
  5. Links: every matched crosswalk row whose map outline is a loaded course's (loaded_courses,
     loaded_course_areas) gives that course its GSPro keys, by the loader's own name rule (one
     course on the outline: names agree; several: exact name). A key another loaded course already
     has stays there. This is how a re-release finds the map already loaded for the original.

Never overwrites a row a person fixed or a course match confirmed (they are never touched: only
keys are added). No map is loaded here. Writes need SUPABASE_SECRET_KEY; --dry-run prints the plan.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.parse
from collections import defaultdict
from pathlib import Path
from typing import Callable

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_crosswalk as bx  # noqa: E402
import course_load_worker as worker  # noqa: E402

LIBRARY_MATCH_SCORE = 0.8
PER_RUN = 60  # new courses looked up per night (Photon's and Overpass's fair use)
NOTE = "From players' GSPro course lists (not on Simulator Golf Tour's list); place from GSPro's location."
# Place types too coarse to search 8 km around ("Ohio", "USA").
COARSE_PLACES = {'country', 'state', 'county', 'region'}


def key_id(key: str) -> str:
    return (key or '').strip().lower()


def search_name(name: str) -> str:
    """GSPro's name without release tags ("Farmlinks Golf Club HD" -> "Farmlinks Golf Club")."""
    text = re.sub(r'\(([^)]*)\)', r' \1 ', name or '')
    text = re.sub(r'\b(hd|v\d+(?:[._]\d+)*|remaster(?:ed)?|copy)\b', ' ', text, flags=re.I)
    return re.sub(r'\s+', ' ', text).strip(' -_') or (name or '').strip()


def plain_name(name: str) -> str:
    return ' '.join(bx.words(search_name(name)))


def library_courses(library: list[dict]) -> dict[str, dict]:
    """Key (any case) -> the newest row for it: key, GSPro name, place."""
    out: dict[str, dict] = {}
    for row in sorted(library, key=lambda r: r.get('seen_at') or ''):
        key = (row.get('course_key') or '').strip()
        if key:
            out[key_id(key)] = {'key': key, 'name': (row.get('course_name') or '').strip(),
                                'location': (row.get('location') or '').strip()}
    return out


def known_keys(crosswalk: list[dict]) -> set[str]:
    keys: set[str] = set()
    for row in crosswalk:
        for value in [*(row.get('gspro_keys') or []), row.get('gspro_folder')]:
            if isinstance(value, str) and value.strip():
                keys.add(key_id(value))
    return keys


def plan_library_rows(library: list[dict], crosswalk: list[dict]) -> tuple[dict[int, list[str]], list[dict]]:
    """(keys to add to existing crosswalk rows, new courses to look up). A key joins an existing row
    only when its GSPro name is exactly that row's name and the places agree, and only one row fits."""
    courses = library_courses(library)
    known = known_keys(crosswalk)
    by_name: dict[str, list[dict]] = defaultdict(list)
    for row in crosswalk:
        by_name[plain_name(row.get('name') or '')].append(row)
    attach: dict[int, list[str]] = defaultdict(list)
    groups: dict[tuple[str, str], dict] = {}
    for kid, course in sorted(courses.items()):
        if kid in known or not course['name']:
            continue
        hits = [row for row in by_name.get(plain_name(course['name']), [])
                if worker.same_place(row.get('location'), course['location'])]
        if len(hits) == 1:
            attach[int(hits[0]['sgt_id'])].append(course['key'])
            continue
        group = groups.setdefault((plain_name(course['name']), worker.gspro_name(course['location'])),
                                  {'name': course['name'], 'location': course['location'], 'keys': []})
        group['keys'].append(course['key'])
    new = []
    for group in groups.values():
        group['keys'] = sorted(set(group['keys']), key=str.lower)
        group['id'] = library_row_id(group['keys'][0])
        new.append(group)
    return dict(attach), sorted(new, key=lambda g: g['name'].lower())


def library_row_id(key: str) -> int:
    """Below zero (SGT's ids are positive) and the same every night for the same key."""
    return -(int(hashlib.sha1(key_id(key).encode()).hexdigest()[:7], 16) + 1)


def fictional_place(location: str) -> bool:
    text = worker.gspro_name(location)
    return not text or 'fictional' in text


def match_library_course(
    group: dict,
    geocode: Callable[[str], dict | None],
    courses_around: Callable[[list[dict]], list[dict]],
    courses_named: Callable[[dict], list[dict]],
) -> dict | None:
    """The crosswalk row for one new course, or None when its place can't be found (next run)."""
    base = {
        'sgt_id': group['id'], 'name': group['name'][:200], 'location': group['location'][:200],
        'gspro_folder': group['keys'][0], 'gspro_keys': group['keys'], 'method': 'auto', 'notes': NOTE,
        'osm_type': None, 'osm_id': None, 'osm_name': None, 'distance_m': None, 'name_score': None,
        'candidates': [], 'lat': None, 'lon': None,
    }
    if fictional_place(group['location']):
        return {**base, 'status': 'fictional'}
    place = geocode(group['location'])
    if not place:
        return None
    course = {'name': search_name(group['name']), 'location': group['location'],
              'lat': place['lat'], 'lon': place['lon']}
    base.update({'lat': round(place['lat'], 6), 'lon': round(place['lon'], 6)})
    m: dict | None = None
    if place.get('type') not in COARSE_PLACES:
        grid: dict = defaultdict(list)
        for el in courses_around([course]):
            grid[(int(el['lat'] // 0.1), int(el['lon'] // 0.1))].append(el)
        m = bx.match(course, grid)
    if not m or m['status'] in ('no-map', 'review'):
        named = bx.match_by_name(course, courses_named(course))
        if named and (not m or named['status'] == 'matched' or m['status'] == 'no-map'):
            m = named
    if not m:
        return {**base, 'status': 'no-map'}
    if m['status'] == 'matched' and (m.get('name_score') or 0) < LIBRARY_MATCH_SCORE:
        m = {**m, 'status': 'review'}
    return {**base, **{k: m.get(k) for k in ('status', 'osm_type', 'osm_id', 'osm_name', 'distance_m',
                                              'name_score', 'candidates')}}


def plan_links(crosswalk: list[dict], loaded: list[dict],
               player_links: list[dict] | None = None) -> dict[tuple[str, str], list[str]]:
    """(table, slug) -> GSPro keys to add: matched rows on the loaded course's own map outline. A key a
    loaded course already has, or a player linked by hand (course_gspro_links), is left where it is."""
    on_outline: dict[tuple[str, int], list[dict]] = defaultdict(list)
    for row in crosswalk:
        if row.get('status') == 'matched' and row.get('osm_type') and row.get('osm_id'):
            on_outline[(row['osm_type'], int(row['osm_id']))].append(row)
    owner: dict[str, str] = {key_id(link['gspro_course_key']): link['course_slug'] for link in player_links or []
                             if link.get('gspro_course_key')}
    for course in loaded:
        for alias in course.get('gspro_aliases') or []:
            owner.setdefault(key_id(alias), course['slug'])
    out: dict[tuple[str, str], list[str]] = {}
    for course in loaded:
        if not course.get('osm_type') or not course.get('osm_id'):
            continue
        # Names without release tags: "Farmlinks Golf Club HD" is named like FarmLinks for this.
        rows = [{**row, 'name': search_name(row.get('name') or '')}
                for row in on_outline.get((course['osm_type'], int(course['osm_id'])), [])]
        if not rows:
            continue
        add = []
        for key in worker.crosswalk_keys_for_name(rows, course.get('name') or ''):
            holder = owner.get(key_id(key))
            if holder is None:
                add.append(key)
                owner[key_id(key)] = course['slug']
        if add:
            out[(course['table'], course['slug'])] = add
    return out


# ------------------------------------------------------------------ outside services

def photon_place(location: str) -> dict | None:
    params = urllib.parse.urlencode({'q': location, 'limit': 1})
    body = json.loads(bx.http(f'{bx.PHOTON_URL}?{params}', headers={'Accept': 'application/json'}, timeout=30))
    for feature in body.get('features') or []:
        coords = (feature.get('geometry') or {}).get('coordinates') or []
        if len(coords) >= 2:
            return {'lat': coords[1], 'lon': coords[0], 'type': (feature.get('properties') or {}).get('type')}
    return None


def get_all(path: str, key: str) -> list[dict]:
    rows: list[dict] = []
    while True:
        page = bx.rest('GET', f'{path}&limit=1000&offset={len(rows)}', key) or []
        rows += page
        if len(page) < 1000:
            return rows


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dry-run', action='store_true', help='read and print the plan; write nothing')
    ap.add_argument('--limit', type=int, default=PER_RUN, help=f'new courses to look up (default {PER_RUN})')
    ap.add_argument('--no-lookups', action='store_true', help='skip step 4 (no Photon or Overpass)')
    args = ap.parse_args()
    key = os.environ.get('SUPABASE_SECRET_KEY')
    if not key:
        print('SUPABASE_SECRET_KEY is not set: nothing to read', flush=True)
        return 0
    now = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())

    library = get_all('gspro_library?select=course_key,course_name,location,seen_at&order=seen_at', key)
    crosswalk = get_all('course_crosswalk?select=sgt_id,name,location,gspro_keys,gspro_folder,status,osm_type,osm_id'
                        '&order=sgt_id', key)
    attach, new = plan_library_rows(library, crosswalk)
    print(f'players\' lists: {len(library_courses(library))} GSPro courses; {len(attach)} crosswalk rows get keys '
          f'by exact name; {len(new)} courses not in the crosswalk', flush=True)

    rows_by_id = {int(r['sgt_id']): r for r in crosswalk}
    for sgt_id, keys in attach.items():
        row = rows_by_id[sgt_id]
        merged = sorted(set(row.get('gspro_keys') or []) | set(keys), key=str.lower)
        print(f"  {row['name']}: + {keys}", flush=True)
        if not args.dry_run:
            bx.rest('PATCH', f'course_crosswalk?sgt_id=eq.{sgt_id}', key, {'gspro_keys': merged, 'updated_at': now},
                    prefer='return=minimal')
        row['gspro_keys'] = merged

    tally: dict[str, int] = defaultdict(int)
    if not args.no_lookups:
        for group in new[:max(0, args.limit)]:
            try:
                row = match_library_course(
                    group,
                    geocode=photon_place,
                    courses_around=bx.osm_courses_around,
                    courses_named=bx.photon_courses,
                )
            except Exception as error:  # noqa: BLE001 - one failed lookup shouldn't stop the run
                tally['lookup failed'] += 1
                print(f"  {group['name']}: lookup failed ({error}); left for the next run", flush=True)
                time.sleep(bx.PHOTON_PAUSE_S * 3)
                continue
            time.sleep(bx.PHOTON_PAUSE_S * 2)
            if row is None:
                tally['place not found'] += 1
                print(f"  {group['name']} ({group['location']}): place not found; next run", flush=True)
                continue
            tally[row['status']] += 1
            print(f"  {group['name']} ({group['location']}) {group['keys']}: {row['status']} "
                  f"{row.get('osm_name')!r} {row.get('distance_m')} m score {row.get('name_score')}", flush=True)
            if not args.dry_run:
                bx.rest('POST', 'course_crosswalk?on_conflict=sgt_id', key, [{**row, 'updated_at': now}],
                        prefer='resolution=ignore-duplicates,return=minimal')
            crosswalk.append(row)

    loaded = [{**r, 'table': 'loaded_courses'} for r in
              get_all('loaded_courses?select=slug,name,gspro_aliases,osm_type,osm_id&order=slug', key)]
    loaded += [{**r, 'table': 'loaded_course_areas'} for r in
               get_all('loaded_course_areas?select=slug,name,gspro_aliases,osm_type,osm_id&order=slug', key)]
    player_links = get_all('course_gspro_links?select=gspro_course_key,course_slug&order=gspro_course_key', key)
    links = plan_links(crosswalk, loaded, player_links)
    by_slug = {(c['table'], c['slug']): c for c in loaded}
    for (table, slug), keys in links.items():
        course = by_slug[(table, slug)]
        aliases = list(dict.fromkeys([*(course.get('gspro_aliases') or []), *keys]))
        print(f"  link {slug}: + {keys}", flush=True)
        if not args.dry_run:
            bx.rest('PATCH', f'{table}?slug=eq.{urllib.parse.quote(slug)}', key, {'gspro_aliases': aliases},
                    prefer='return=minimal')
    print(json.dumps({'keysAddedToRows': sum(len(k) for k in attach.values()), 'newCourses': dict(tally),
                      'leftForNextRun': max(0, len(new) - args.limit) if not args.no_lookups else len(new),
                      'loadedCoursesLinked': len(links), 'dryRun': args.dry_run}, indent=1), flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
