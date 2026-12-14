#!/usr/bin/env python3
"""Two 18s in one outline are sorted into two courses (Antelope Hills, 14 Dec). Run: python tools/course_model/test_split_courses.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import split_courses as S  # noqa: E402

LAT0, LON0 = 34.64, -112.42
M = 1 / 111_320.0


def hole(ref, x0, y0, x1, y1, way, tags=None):
    """A hole line from (x0, y0) to (x1, y1) metres east/north of the origin."""
    return {'type': 'way', 'id': way, 'tags': {'golf': 'hole', 'ref': str(ref), **(tags or {})},
            'geometry': [{'lat': LAT0 + y0 * M, 'lon': LON0 + x0 * M * 1.215}, {'lat': LAT0 + y1 * M, 'lon': LON0 + x1 * M * 1.215}]}


def loop(y_base, way0, tags=None, reverse_every=0):
    """18 holes snaking east then back west, each 350 m, 60 m between a green and the next tee."""
    out = []
    for n in range(1, 19):
        i = n - 1 if n <= 9 else 18 - n
        y = y_base + (0 if n <= 9 else 120)
        x0, x1 = (i * 410, i * 410 + 350) if n <= 9 else (i * 410 + 350, i * 410)
        if reverse_every and n % reverse_every == 0:
            x0, x1 = x1, x0   # a mapper who drew this one green to tee
        out.append(hole(n, x0, y, x1, y, way0 + n, tags(n) if tags else None))
    return out


# By walking: no helpful tags, some holes drawn backwards, the list shuffled.
north, south = loop(900, 1000, reverse_every=4), loop(0, 2000, reverse_every=5)
mixed = [el for pair in zip(south, north) for el in pair][::-1] + [{'type': 'way', 'id': 9, 'tags': {'golf': 'green'}, 'geometry': []}]
courses = S.split_two_courses(mixed)
assert [c['part'] for c in courses] == ['north', 'south'], courses
assert {el['id'] for el in courses[0]['holes'].values()} == {1000 + n for n in range(1, 19)}, 'north 18 kept together'
assert {el['id'] for el in courses[1]['holes'].values()} == {2000 + n for n in range(1, 19)}
assert courses[0]['lat'] > courses[1]['lat']

# By tag, even when the two courses are woven through each other.
woven = loop(0, 3000, tags=lambda n: {'name': f'Hole {n} North Course'}) + loop(60, 4000, tags=lambda n: {'name': f'South {n}'})
tagged = S._by_tag({n: [woven[n - 1], woven[17 + n]] for n in range(1, 19)})
assert tagged and {el['id'] for el in tagged[0].values()} == {3000 + n for n in range(1, 19)}

# East and west.
ew = S.split_two_courses([hole(n, 0, n * 400, 0, n * 400 + 350, 5000 + n) for n in range(1, 10)]
                         + [hole(n, 800, n * 400, 800, n * 400 + 350, 6000 + n) for n in range(1, 10)])
assert [c['part'] for c in ew] == ['east', 'west'] and len(ew[0]['holes']) == 9, ew

# Not two courses: one course, or a hole drawn three times.
assert S.split_two_courses(loop(0, 7000)) is None
assert S.split_two_courses(north + south + [hole(3, 5, 5, 300, 5, 8000)]) is None

# A hole drawn for one course only: that course is complete, the other isn't.
short = S.split_two_courses(north + [el for el in south if el['tags']['ref'] != '3'])
assert [(c['part'], c['complete'], len(c['holes'])) for c in short] == [('north', True, 18), ('south', False, 17)], short
assert {el['id'] for el in short[1]['holes'].values()} == {2000 + n for n in range(1, 19) if n != 3}

# Keeping one: the other's hole lines go, everything else stays.
payload = {'elements': list(mixed)}
assert S.keep_one_course(payload, 'south') == list(range(1, 19))
assert sorted(el['id'] for el in payload['elements']) == [9] + [2000 + n for n in range(1, 19)]
untouched = {'elements': list(mixed)}
assert S.keep_one_course(untouched, 'east') is None and len(untouched['elements']) == len(mixed)

assert S.part_from_name('Antelope Hills Golf Course (North)') == 'north'
assert S.part_from_name('Antelope Hills Golf Course (south) ') == 'south'
assert S.part_from_name('North Shore Golf Club') is None

# The importer takes the asked-for course and then finds one route per hole.
import fetch_osm_course_snapshot as fetcher  # noqa: E402
both = {'elements': list(mixed)}
try:
    fetcher.validate_holes(both)
    raise AssertionError('two courses must not pass without a pick')
except ValueError as exc:
    assert 'mapped twice in different places' in str(exc)
picked = {'elements': list(mixed)}
holes = fetcher.validate_holes(picked, course_part='north')
assert sorted(holes) == list(range(1, 19)) and all(1000 < way <= 1018 for _, way in holes.values()), holes
print('PASS: split courses')
