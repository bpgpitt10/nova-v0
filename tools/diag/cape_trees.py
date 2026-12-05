"""Throwaway: compare Cape Kidnappers area package before and after the 3 Dec reload.
Prints only counts and areas (course geometry, no player data)."""
import json, math, sys, urllib.request, collections

def area_m2(ring):
    if len(ring) < 3: return 0.0
    lat0 = sum(p[0] for p in ring) / len(ring)
    k = 111_320.0
    pts = [((p[1]) * k * math.cos(math.radians(lat0)), p[0] * 110_540.0) for p in ring]
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]))) / 2

def rings(feat):
    for key in ('latLon', 'polygon', 'ring', 'outer', 'coordinates', 'points'):
        v = feat.get(key) if isinstance(feat, dict) else None
        if isinstance(v, list) and v and isinstance(v[0], list) and len(v[0]) == 2 and isinstance(v[0][0], (int, float)):
            return [v]
        if isinstance(v, list) and v and isinstance(v[0], list) and isinstance(v[0][0], list):
            return v
    return []

def summary(name, p):
    a = p['area']
    print(f'== {name}: terrain source', (a.get('terrain') or {}).get('source'), 'res', (a.get('terrain') or {}).get('sourceResolutionMeters'))
    for group in ('surfaces', 'context'):
        for kind, feats in (a.get(group) or {}).items():
            feats = feats if isinstance(feats, list) else []
            tot = sum(area_m2(r[0]) for f in feats for r in [rings(f)] if r)
            print(f'  {group}.{kind}: {len(feats)} polygons, {tot/10_000:.1f} ha')
    e = p.get('enrichment') or {}
    t = e.get('trees')
    if isinstance(t, dict):
        print('  enrichment.trees keys', list(t.keys())[:12])
        for k, v in t.items():
            if isinstance(v, list): print(f'    {k}: {len(v)} items; sample keys', list(v[0].keys())[:8] if v and isinstance(v[0], dict) else type(v[0]).__name__ if v else None)
            elif isinstance(v, (int, float, str)): print(f'    {k}: {v}')
    elif isinstance(t, list):
        print('  enrichment.trees list', len(t), 'sample', json.dumps(t[0])[:200] if t else None)
    if group := (a.get('surfaces') or {}).get('fairway'):
        f0 = group[0] if isinstance(group, list) and group else None
        print('  sample fairway keys', list(f0.keys()) if isinstance(f0, dict) else type(f0).__name__)

old = json.load(open('diag-results/cape-kidnappers/backup/cape-kidnappers-area--course-area-v1.json'))
new = json.loads(urllib.request.urlopen('https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages/cape-kidnappers-area/course-area-v1.json', timeout=120).read())
summary('before reload', old)
summary('after reload', new)
