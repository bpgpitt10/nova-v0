#!/usr/bin/env python3
"""Scotland LiDAR terrain for the course loader (Scottish Public Sector LiDAR).

The Scottish Government publishes its LiDAR surveys as open data (Open
Government Licence v3) in a public AWS bucket, as cloud-optimized GeoTIFFs on
the British National Grid (EPSG:27700):

  https://srsp-open-data.s3.eu-west-2.amazonaws.com/lidar/<programme>/{dtm,dsm}/27700/gridded/<tile>.tif

Coverage is patchy: several programmes flown 2011-2026 each cover part of the
country, and they overlap. Tile names say where each tile is:

  NO5017_50cm_DTM_ScotlandNationalLiDAR.tif   1 km   (national programme, coastal 2025-26)
  NO51NW_50CM_DTM_PHASE4.tif                  5 km   (phases 3-6: a quarter of a 10 km square)
  NO51_1M_DTM_PHASE1.tif                      10 km  (phases 1-2)

This lists each programme's tiles in the 100 km squares the course touches,
keeps those over the course, and orders them newest programme first: the COG
reader fills the course grid from the first tile that has a height and only
uses older surveys for what is still empty. It's chosen only when the course's
own golf features land on real heights (same rule as England and France), so
a course outside the flown areas still falls back to 30 m.

Licence: Open Government Licence v3.0, Crown copyright Scottish Government.
"""
from __future__ import annotations

import re
import urllib.parse
import urllib.request
from typing import Sequence

import england_lidar  # noqa: E402  (same folder; BNG box, coverage check)

BUCKET = 'https://srsp-open-data.s3.eu-west-2.amazonaws.com/'
# Newest first. HES (archaeology sites) and the island surveys are left out.
PROGRAMMES = [
    ('Scotland National LiDAR (2025-)', 'lidar/national-lidar-programme/'),
    ('Scotland coastal LiDAR 2025-26', 'lidar/coastal/coastal-2025-2026/'),
    ('Scotland LiDAR phase 6', 'lidar/phase-6/'),
    ('Scotland LiDAR phase 5', 'lidar/phase-5/'),
    ('Scotland LiDAR phase 4', 'lidar/phase-4/'),
    ('Scotland LiDAR phase 3', 'lidar/phase-3/'),
    ('Scotland LiDAR phase 2', 'lidar/phase-2/'),
    ('Scotland LiDAR phase 1', 'lidar/phase-1/'),
]
COLLECTION = 'Scottish Public Sector LiDAR'
LICENCE = 'Open Government Licence v3.0, Crown copyright Scottish Government'
# Scotland's ground runs from sea level to Ben Nevis (1,345 m).
VALID_RANGE = (-100.0, 1400.0)
QUARTERS = {'SW': (0, 0), 'SE': (5000, 0), 'NW': (0, 5000), 'NE': (5000, 5000)}
TILE = re.compile(r'^(?P<sq>[A-Z]{2})(?P<digits>\d{2}|\d{4})(?P<q>NW|NE|SW|SE)?_', re.I)
USER_AGENT = 'the-looper-course-loader/1.0'


def in_scotland(w: float, s: float, e: float, n: float) -> bool:
    """A box test for mainland Scotland and its islands (cheap gate before any request)."""
    return 54.6 <= s and n <= 61.0 and -8.7 <= w and e <= -0.6


def square_origin(letters: str) -> tuple[int, int]:
    """South-west corner (metres) of an Ordnance Survey 100 km square, e.g. 'NO' -> (300000, 700000)."""
    a = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'  # no I
    l1, l2 = a.index(letters[0].upper()), a.index(letters[1].upper())
    e = ((l1 - 2) % 5) * 5 + l2 % 5
    n = 19 - (l1 // 5) * 5 - l2 // 5
    return e * 100_000, n * 100_000


def square_letters(x: float, y: float) -> str:
    a = 'ABCDEFGHJKLMNOPQRSTUVWXYZ'
    e100, n100 = int(x // 100_000), int(y // 100_000)
    l1 = (19 - n100) - (19 - n100) % 5 + (e100 + 10) // 5
    l2 = (19 - n100) * 5 % 25 + e100 % 5
    return a[l1] + a[l2]


def tile_bounds(name: str) -> tuple[int, int, int, int] | None:
    """Bounds (BNG metres) of a tile from its file name; None if the name isn't a grid tile."""
    m = TILE.match(name)
    if not m:
        return None
    x0, y0 = square_origin(m.group('sq'))
    d = m.group('digits')
    if len(d) == 4:  # 1 km
        x, y, size = x0 + int(d[:2]) * 1000, y0 + int(d[2:]) * 1000, 1000
    else:  # 10 km, or a 5 km quarter of one
        x, y, size = x0 + int(d[0]) * 10_000, y0 + int(d[1]) * 10_000, 10_000
        if m.group('q'):
            dx, dy = QUARTERS[m.group('q').upper()]
            x, y, size = x + dx, y + dy, 5000
    return x, y, x + size, y + size


def _list(prefix: str) -> list[str]:
    keys, token = [], None
    while True:
        q = {'list-type': '2', 'prefix': prefix, 'max-keys': '1000'}
        if token:
            q['continuation-token'] = token
        req = urllib.request.Request(BUCKET + '?' + urllib.parse.urlencode(q), headers={'User-Agent': USER_AGENT})
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = resp.read().decode()
        keys += re.findall(r'<Key>([^<]+)</Key>', body)
        m = re.search(r'<NextContinuationToken>([^<]+)<', body)
        if not m:
            return keys
        token = m.group(1)


def _squares(box) -> list[str]:
    x0, y0, x1, y1 = box
    out = []
    for x in (x0, x1):
        for y in (y0, y1):
            sq = square_letters(x, y)
            if sq not in out:
                out.append(sq)
    return out


def _overlaps(a, b) -> bool:
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def find_tiles(box, list_keys=_list) -> list[dict]:
    """Tiles over the box, newest programme first: [{id, programme, bbox, dtm, dsm}]."""
    items = []
    for label, prog in PROGRAMMES:
        for sq in _squares(box):
            dtm_keys = list_keys(f'{prog}dtm/27700/gridded/{sq}')
            if not dtm_keys:
                continue
            dsm_names = {k.rsplit('/', 1)[1] for k in list_keys(f'{prog}dsm/27700/gridded/{sq}')}
            for key in dtm_keys:
                name = key.rsplit('/', 1)[1]
                if not name.lower().endswith('.tif'):
                    continue
                bounds = tile_bounds(name)
                if not bounds or not _overlaps(bounds, box):
                    continue
                dsm_name = re.sub('DTM', 'DSM', name, flags=re.I)
                dsm_name = next((n for n in dsm_names if n.lower() == dsm_name.lower()), None)
                items.append({'id': name.rsplit('.', 1)[0], 'programme': label, 'bbox': list(bounds),
                              'dtm': BUCKET + key,
                              'dsm': BUCKET + key.replace('/dtm/', '/dsm/').rsplit('/', 1)[0] + '/' + dsm_name
                              if dsm_name else None})
    return items


def feature_cover(items: list[dict], points_bng) -> float:
    """Share of the points that land on a real height in any of the tiles."""
    import math

    import numpy as np
    import rasterio

    hit = np.zeros(len(points_bng), dtype=bool)
    for item in items:
        bx0, by0, bx1, by1 = item['bbox']
        inside = [i for i, (x, y) in enumerate(points_bng) if bx0 <= x < bx1 and by0 <= y < by1 and not hit[i]]
        if not inside:
            continue
        with rasterio.open(item['dtm']) as src:
            values = [v[0] for v in src.sample([points_bng[i] for i in inside], masked=True)]
        for i, v in zip(inside, values):
            ok = not np.ma.is_masked(v) and math.isfinite(float(v)) and VALID_RANGE[0] < float(v) < VALID_RANGE[1]
            hit[i] = hit[i] or ok
    return float(hit.mean()) if len(points_bng) else 0.0


def search(bbox_lonlat: Sequence[float], feature_lon_lats: Sequence[tuple[float, float]] = ()) -> dict | None:
    """Scottish LiDAR tiles covering the course, newest first, or None where they don't cover
    the course's golf features."""
    w, s, e, n = (float(v) for v in bbox_lonlat)
    if not in_scotland(w, s, e, n):
        return None
    box = england_lidar.bng_box((w, s, e, n))
    items = find_tiles(box)
    if not items:
        return None
    points = list(feature_lon_lats) or [((w + e) / 2, (s + n) / 2)]
    cover = feature_cover(items, england_lidar._to_bng(points))
    if cover < england_lidar.MIN_FEATURE_COVER:
        print(f'Scottish LiDAR covers {cover:.0%} of the course features: not using it')
        return None
    return {'collection': COLLECTION, 'crs': 'EPSG:27700', 'items': items, 'featureCover': round(cover, 4),
            'programmes': list(dict.fromkeys(i['programme'] for i in items)),
            'licence': LICENCE, 'provider': 'srsp-1m'}
