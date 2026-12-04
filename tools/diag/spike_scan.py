"""Throwaway: find terrain spikes (cells far below the ground around them) in every published package."""
import base64, json, sys, urllib.request, zlib
from pathlib import Path
import numpy as np

STORE = 'https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages/{}/{}'


def grids(o):
    if isinstance(o, dict):
        if 'valuesBase64' in o and 'elevationOffsetFt' in o:
            yield o
        for v in o.values():
            yield from grids(v)
    elif isinstance(o, list):
        for v in o:
            yield from grids(v)


def scan(name, pkg):
    worst, spikes, sources = 0.0, 0, set()
    for t in grids(pkg):
        raw = np.frombuffer(zlib.decompress(base64.b64decode(t['valuesBase64'])), dtype='<u2').reshape(t['height'], t['width'])
        z = np.where(raw == t['nodata'], np.nan, raw / 10 + t['elevationOffsetFt'])
        v = z[np.isfinite(z)]
        if v.size < 10:
            continue
        floor = np.percentile(v, 1)
        deep = v < floor - 100
        spikes += int(deep.sum())
        worst = min(worst, float(v.min() - floor))
        sources.add(str(t.get('source') or t.get('sourceResolutionMeters')))
        print(f'   heights ft: min {v.min():.0f}  median {np.median(v):.0f}  max {v.max():.0f}  spread {v.max()-v.min():.0f}')
    flag = 'SPIKES' if spikes else 'ok'
    print(f'{flag:6} {name:45} cells {spikes:6}  deepest {worst:9.0f} ft below 1st pct  {sorted(sources)}')
    return spikes


bad = 0
for slug in ('paiute-snow-mountain-area',):
    pkg = json.loads(urllib.request.urlopen(STORE.format(slug, 'course-area-v1.json'), timeout=120).read())
    bad += scan(f'area:{slug}', pkg) > 0
print('packages with spikes:', bad)
