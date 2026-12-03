#!/usr/bin/env python3
"""England 1 m LiDAR terrain for the course loader (Environment Agency).

The Environment Agency publishes its national LiDAR composite (about 99% of
England at 1 m) as open data through OGC Web Coverage Services:

  https://environment.data.gov.uk/spatialdata/<layer>/wcs   (WCS 2.0.1, GeoServer)
    lidar-composite-digital-terrain-model-dtm-1m              bare earth (DTM)
    lidar-composite-digital-surface-model-first-return-dsm-1m surface (first-return DSM)

GetCoverage returns a GeoTIFF on the British National Grid (EPSG:27700), 1 m,
for any box (2 x 2 km comes back in about 3 s). There is no tile catalogue,
so this module cuts the course box into blocks itself and returns them in the
shape nrcan_hrdem.search / linz_elevation.search return
({collection, items: [{id, dtm, dsm}]}), so the dem and chm stages read it the
same way. The service streams a fresh file per request (no byte ranges), so
local_copy() downloads each block once and the COG reader opens the file.

Before choosing it the find stage checks the course's own golf features land
on real heights: England only (Wales and Scotland have no data here), and the
sea is nodata, so a links course next to the water still qualifies.

Licence: Open Government Licence v3.0, (c) Environment Agency copyright and/or
database right. All rights reserved.
"""
from __future__ import annotations

import hashlib
import math
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Iterable, Sequence

BASE = 'https://environment.data.gov.uk/spatialdata/'
DTM = ('lidar-composite-digital-terrain-model-dtm-1m',
       '13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m')
DSM = ('lidar-composite-digital-surface-model-first-return-dsm-1m',
       'df4e3ec3-315e-48aa-aaaf-b5ae74d7b2bb__Lidar_Composite_Elevation_FZ_DSM_1m')
COLLECTION = 'Environment Agency LIDAR Composite 1 m'
LICENCE = ('Open Government Licence v3.0, (c) Environment Agency copyright and/or database right. '
           'All rights reserved.')
CRS = 'EPSG:27700'
# The DTM coverage's envelope (DescribeCoverage), British National Grid metres.
ENVELOPE = (80000.0, 4000.0, 656000.0, 665000.0)
BLOCK_M = 2000
PAD_M = 10
# Share of the course's own golf-feature points that must land on real heights.
MIN_FEATURE_COVER = 0.98
USER_AGENT = 'the-looper-course-loader/1.0'
CACHE = Path(tempfile.gettempdir()) / 'looper-ea-lidar'
LOWEST_M, HIGHEST_M = -100.0, 1100.0


def in_great_britain(w: float, s: float, e: float, n: float) -> bool:
    """A box test for the British mainland and islands (cheap gate before any request)."""
    return 49.8 <= s and n <= 61.0 and -8.7 <= w and e <= 2.0


def coverage_url(layer: tuple[str, str], x0: float, y0: float, x1: float, y1: float) -> str:
    name, coverage_id = layer
    query = [('service', 'WCS'), ('version', '2.0.1'), ('request', 'GetCoverage'),
             ('CoverageId', coverage_id), ('format', 'image/tiff'),
             ('subset', f'E({int(x0)},{int(x1)})'), ('subset', f'N({int(y0)},{int(y1)})')]
    return f'{BASE}{name}/wcs?' + urllib.parse.urlencode(query, safe='(),')


def _to_bng(lon_lats: Iterable[tuple[float, float]]) -> list[tuple[float, float]]:
    from pyproj import Transformer

    to_bng = Transformer.from_crs('EPSG:4326', CRS, always_xy=True)
    return [to_bng.transform(lon, lat) for lon, lat in lon_lats]


def bng_box(bbox_lonlat: Sequence[float]) -> tuple[float, float, float, float]:
    """The lon/lat box on the British National Grid, densified edges, padded, whole metres."""
    w, s, e, n = (float(v) for v in bbox_lonlat)
    edge = [(w + (e - w) * i / 10, s) for i in range(11)] + [(w + (e - w) * i / 10, n) for i in range(11)] \
        + [(w, s + (n - s) * i / 10) for i in range(11)] + [(e, s + (n - s) * i / 10) for i in range(11)]
    xs, ys = zip(*_to_bng(edge))
    return (math.floor(min(xs)) - PAD_M, math.floor(min(ys)) - PAD_M,
            math.ceil(max(xs)) + PAD_M, math.ceil(max(ys)) + PAD_M)


def blocks(box: Sequence[float], size: int = BLOCK_M) -> list[tuple[int, int, int, int]]:
    """Cut a BNG box into blocks of at most `size` metres that tile it exactly."""
    x0, y0, x1, y1 = (int(v) for v in box)
    out = []
    for bx in range(x0, x1, size):
        for by in range(y0, y1, size):
            out.append((bx, by, min(bx + size, x1), min(by + size, y1)))
    return out


def _clean(src_path: Path, dst_path: Path, lowest: float | None = None, highest: float | None = None,
           crs: str | None = None) -> None:
    """Rewrite a block with every non-height as NaN nodata. The service marks
    most gaps with its declared nodata, but some (open sea) come back as large
    negative numbers that bilinear resampling would smear into the ground
    (a -3,000 ft cell at Birkdale's shoreline in the dry run)."""
    import numpy as np
    import rasterio

    with rasterio.open(src_path) as src:
        z = src.read(1, masked=True).astype('float32').filled(np.nan)
        profile = src.profile
    # England's lowest ground is about -4 m (the Fens); its highest under 1,000 m.
    lo = LOWEST_M if lowest is None else lowest
    hi = HIGHEST_M if highest is None else highest
    z[~np.isfinite(z) | (z < lo) | (z > hi)] = np.nan
    profile.update(dtype='float32', nodata=float('nan'), count=1, compress='deflate')
    if crs:
        # Some services write a home-made description of their grid; name it properly.
        profile.update(crs=crs)
    tmp = dst_path.with_suffix('.part')
    with rasterio.open(tmp, 'w', **profile) as dst:
        dst.write(z, 1)
    tmp.replace(dst_path)


def local_copy(url: str, tries: int = 3, *, lowest: float | None = None, highest: float | None = None,
               crs: str | None = None) -> str:
    """Download a coverage block once (cached by URL) and return the file path. Heights outside
    lowest..highest metres (default: England's) become nodata; crs, if given, replaces the file's."""
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / (hashlib.sha256(url.encode()).hexdigest()[:24] + '.tif')
    if path.exists() and path.stat().st_size > 0:
        return str(path)
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
            with urllib.request.urlopen(req, timeout=300) as resp:
                kind = resp.headers.get('Content-Type') or ''
                body = resp.read()
            if 'tiff' not in kind:
                raise RuntimeError(f'not a GeoTIFF ({kind}): {body[:200]!r}')
            raw = path.with_suffix('.raw')
            raw.write_bytes(body)
            _clean(raw, path, lowest, highest, crs)
            raw.unlink(missing_ok=True)
            return str(path)
        except (urllib.error.URLError, TimeoutError, RuntimeError) as exc:
            last = exc
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f'Environment Agency LiDAR: {url}: {last}')


def feature_cover(items: list[dict], points_bng: list[tuple[float, float]], fetch=None) -> float:
    """Share of the points (in the blocks' grid) that land on a real DTM height in the downloaded
    blocks. fetch downloads a block (default: this module's local_copy)."""
    import numpy as np
    import rasterio

    if not points_bng:
        return 0.0
    hit = np.zeros(len(points_bng), dtype=bool)
    for item in items:
        bx0, by0, bx1, by1 = item['bbox']
        inside = [i for i, (x, y) in enumerate(points_bng) if bx0 <= x < bx1 and by0 <= y < by1 and not hit[i]]
        if not inside:
            continue
        with rasterio.open((fetch or local_copy)(item['dtm'])) as src:
            values = [v[0] for v in src.sample([points_bng[i] for i in inside], masked=True)]
        for i, v in zip(inside, values):
            ok = not np.ma.is_masked(v) and math.isfinite(float(v)) and -1000 < float(v) < 9000
            hit[i] = hit[i] or ok
    return float(hit.mean())


def search(bbox_lonlat: Sequence[float], feature_lon_lats: Sequence[tuple[float, float]] = ()) -> dict | None:
    """England 1 m LiDAR blocks covering the course: {collection, items: [{id, bbox, dtm, dsm}]},
    or None outside England or where the composite doesn't cover the course's golf features."""
    w, s, e, n = (float(v) for v in bbox_lonlat)
    if not in_great_britain(w, s, e, n):
        return None
    box = bng_box((w, s, e, n))
    ex0, ey0, ex1, ey1 = ENVELOPE
    if box[2] <= ex0 or box[0] >= ex1 or box[3] <= ey0 or box[1] >= ey1:
        return None
    items = [{'id': f'E{x0}-{x1}_N{y0}-{y1}', 'bbox': [x0, y0, x1, y1],
              'dtm': coverage_url(DTM, x0, y0, x1, y1), 'dsm': coverage_url(DSM, x0, y0, x1, y1)}
             for x0, y0, x1, y1 in blocks(box)]
    # Check the course itself, not the box: the sea (links courses) is nodata.
    points = list(feature_lon_lats) or [((w + e) / 2, (s + n) / 2)]
    cover = feature_cover(items, _to_bng(points))
    if cover < MIN_FEATURE_COVER:
        print(f'Environment Agency LiDAR covers {cover:.0%} of the course features: not using it')
        return None
    return {'collection': COLLECTION, 'crs': CRS, 'items': items, 'featureCover': round(cover, 4),
            'licence': LICENCE, 'provider': 'ea-1m'}
