#!/usr/bin/env python3
"""France 1 m terrain for the course loader (IGN Géoplateforme).

IGN publishes its national elevation models as open data (Etalab 2.0) through
the Géoplateforme map service, which returns real heights as a float GeoTIFF
for any box on the Lambert-93 grid (EPSG:2154):

  https://data.geopf.fr/wms-r/wms   (WMS 1.3.0 GetMap, FORMAT=image/geotiff)
    IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93  LiDAR HD bare earth (being flown)
    IGNF_LIDAR-HD_MNS_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93  LiDAR HD surface
    ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES                   RGE ALTI 1 m bare earth (all of France)
    ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES.MNS               its surface model

(The old WCS endpoint is gone; a 4 x 4 km block of 1 m cells comes back in
about 4 s from GitHub's runners, 3 Dec 2026.)

LiDAR HD is used where it covers the course's own golf features; otherwise
RGE ALTI, which covers the whole country. Each pair (bare earth + surface)
comes from the same programme, so DSM - DTM gives tree heights. Blocks come
back in the shape england_lidar.search returns, so the dem and chm stages read
them the same way.

Licence: Etalab Open Licence 2.0, IGN.
"""
from __future__ import annotations

import math
import urllib.parse
from typing import Sequence

import england_lidar  # noqa: E402  (same folder; block cutter, downloader, coverage check)

WMS = 'https://data.geopf.fr/wms-r/wms'
CRS = 'EPSG:2154'
PAIRS = [
    ('IGN LiDAR HD',
     'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93',
     'IGNF_LIDAR-HD_MNS_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93'),
    ('IGN RGE ALTI 1 m',
     'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES',
     'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES.MNS'),
]
LICENCE = 'Etalab Open Licence 2.0, IGN (Institut national de l’information géographique et forestière)'
BLOCK_M = 2000
PAD_M = 10
# Mainland France and Corsica: the lowest ground is about -4 m, Mont Blanc 4,806 m.
LOWEST_M, HIGHEST_M = -100.0, 4900.0


def in_france(w: float, s: float, e: float, n: float) -> bool:
    """A box test for mainland France and Corsica (cheap gate before any request)."""
    return 41.2 <= s and n <= 51.2 and -5.3 <= w and e <= 9.7


def map_url(layer: str, x0: float, y0: float, x1: float, y1: float) -> str:
    q = {'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetMap', 'LAYERS': layer, 'STYLES': '',
         'CRS': CRS, 'BBOX': f'{int(x0)},{int(y0)},{int(x1)},{int(y1)}',
         'WIDTH': int(x1 - x0), 'HEIGHT': int(y1 - y0), 'FORMAT': 'image/geotiff'}
    return f'{WMS}?' + urllib.parse.urlencode(q)


def local_copy(url: str, tries: int = 3) -> str:
    return england_lidar.local_copy(url, tries, lowest=LOWEST_M, highest=HIGHEST_M, crs=CRS)


def lambert_box(bbox_lonlat: Sequence[float]) -> tuple[int, int, int, int]:
    from pyproj import Transformer

    w, s, e, n = (float(v) for v in bbox_lonlat)
    edge = [(w + (e - w) * i / 10, s) for i in range(11)] + [(w + (e - w) * i / 10, n) for i in range(11)] \
        + [(w, s + (n - s) * i / 10) for i in range(11)] + [(e, s + (n - s) * i / 10) for i in range(11)]
    to_l93 = Transformer.from_crs('EPSG:4326', CRS, always_xy=True)
    xs, ys = zip(*[to_l93.transform(lon, lat) for lon, lat in edge])
    return (math.floor(min(xs)) - PAD_M, math.floor(min(ys)) - PAD_M,
            math.ceil(max(xs)) + PAD_M, math.ceil(max(ys)) + PAD_M)


def search(bbox_lonlat: Sequence[float], feature_lon_lats: Sequence[tuple[float, float]] = ()) -> dict | None:
    """France 1 m blocks covering the course: {collection, items: [{id, bbox, dtm, dsm}]}, or None
    outside France or where neither model covers the course's golf features."""
    from pyproj import Transformer

    w, s, e, n = (float(v) for v in bbox_lonlat)
    if not in_france(w, s, e, n):
        return None
    box = lambert_box((w, s, e, n))
    to_l93 = Transformer.from_crs('EPSG:4326', CRS, always_xy=True)
    points = list(feature_lon_lats) or [((w + e) / 2, (s + n) / 2)]
    points_l93 = [to_l93.transform(lon, lat) for lon, lat in points]
    for name, dtm, dsm in PAIRS:
        items = [{'id': f'X{x0}-{x1}_Y{y0}-{y1}', 'bbox': [x0, y0, x1, y1],
                  'dtm': map_url(dtm, x0, y0, x1, y1), 'dsm': map_url(dsm, x0, y0, x1, y1)}
                 for x0, y0, x1, y1 in england_lidar.blocks(box, BLOCK_M)]
        try:
            cover = england_lidar.feature_cover(items, points_l93, fetch=local_copy)
        except Exception as exc:  # noqa: BLE001  (a layer the service doesn't serve here)
            print(f'{name}: {exc}')
            continue
        if cover >= england_lidar.MIN_FEATURE_COVER:
            return {'collection': name, 'crs': CRS, 'items': items, 'featureCover': round(cover, 4),
                    'licence': LICENCE, 'provider': 'ign-1m'}
        print(f'{name} covers {cover:.0%} of the course features: not using it')
    return None
