"""Throwaway (never merge): area packages with flat terrain."""
import base64, json, struct, sys, urllib.request, zlib
bad = 0
for url in sys.argv[1].split():
    slug = url.split('/')[-2]
    try:
        with urllib.request.urlopen(url, timeout=90) as r: pkg = json.load(r)
    except Exception: print(f'{slug}: not read'); continue
    grids = []
    def walk(o):
        if isinstance(o, dict):
            if 'valuesBase64' in o and 'elevationOffsetFt' in o: grids.append(o); return
            for v in o.values(): walk(v)
        elif isinstance(o, list):
            for v in o: walk(v)
    walk(pkg)
    flat = 0; lo = []
    for t in grids:
        raw = base64.b64decode(t['valuesBase64'])
        if t.get('compression') == 'deflate': raw = zlib.decompress(raw)
        vals = [v for v in struct.unpack('<%dH' % (len(raw) // 2), raw) if v != t.get('nodata', 65535)]
        if not vals or max(vals) - min(vals) < 5: flat += 1
        lo.append(t['elevationOffsetFt'])
    flag = flat > 0
    bad += flag
    print(f"{'BAD ' if flag else 'ok  '}{slug}: {len(grids)} grids, {flat} flat, lowest {min(lo) if lo else None} ft")
print(f'TOTAL areas bad {bad}')
