"""Throwaway (never merge): find loaded courses whose terrain is flat or far off their greens' heights."""
import base64, json, struct, sys, urllib.request, zlib
BASE = 'https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages/'
SLUGS = sys.argv[1].split()
def get(url):
    try:
        with urllib.request.urlopen(url, timeout=60) as r: return json.load(r)
    except Exception as e: return None
bad = 0
for item in SLUGS:
    slug, lidar = item.split(':')[0], item.endswith(':L')
    pkg = get(BASE + slug + ('/course-v1-lidar.json' if lidar else '/course-v1.json'))
    if pkg is None: print(f'{slug}: package not read'); continue
    flat = n = 0; means = []; capped = 0
    for h in pkg.get('holes', {}).values():
        t = h.get('terrain')
        if not t or not t.get('valuesBase64'): continue
        raw = zlib.decompress(base64.b64decode(t['valuesBase64']))
        vals = [v for v in struct.unpack('<%dH' % (len(raw) // 2), raw) if v != 65535]
        n += 1
        ft = [t['elevationOffsetFt'] + v / 10 for v in vals]
        if ft and sum(1 for v in ft if abs(v - 1075.03) < 0.06) / len(ft) >= 0.01: capped += 1
        if not vals or max(vals) - min(vals) < 5: flat += 1
        else: means.append(t['elevationOffsetFt'] + sum(vals) / len(vals) / 10)
    gd = get(BASE + slug + '/green-detail-v1.json')
    gm = [h['greenSummary']['meanElevationFt'] for h in (gd or {}).get('holes', {}).values() if h.get('greenSummary')]
    tm = sum(means) / len(means) if means else None
    gmean = sum(gm) / len(gm) if gm else None
    gap = abs(tm - gmean) if tm is not None and gmean is not None else None
    flag = flat > 0 or capped > 0 or (gap is not None and gap > 30)
    bad += flag
    print(f"{'BAD ' if flag else 'ok  '}{slug}{' (lidar)' if lidar else ''}: {n} holes, {flat} flat, {capped} capped, terrain {tm and round(tm)} ft, greens {gmean and round(gmean)} ft")
print(f'TOTAL {len(SLUGS)} courses, {bad} bad')
