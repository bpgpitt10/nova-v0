"""Throwaway: Boulder Creek packages after the LiDAR reload (totals only)."""
import base64, json, struct, subprocess, sys, urllib.request, zlib
B = 'https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages/boulder-creek/'
def get(n):
    with urllib.request.urlopen(B + n, timeout=60) as r: return json.load(r)
base, lidar = get('course-v1.json'), get('course-v1-lidar.json')
try: green = get('green-detail-v1.json')
except Exception as e: green = None; print('green detail:', e)
for n, p in (('course-v1.json', base), ('course-v1-lidar.json', lidar)):
    json.dump(p, open('/tmp/' + n, 'w'))
    print(n, 'courseId', p.get('courseId'), 'schema', p.get('schemaVersion'), 'holes', len(p.get('holes', {})))
    print(subprocess.run([sys.executable, 'tools/course_model/validate_package.py', '/tmp/' + n], capture_output=True, text=True).stdout[-900:])
diff = 0
for k in base['holes']:
    a = base['holes'][k]['coordinateFrame']; b = lidar['holes'].get(k, {}).get('coordinateFrame')
    if not b or a.get('anchorLatLon') != b.get('anchorLatLon') or a.get('headingDegreesTrue') != b.get('headingDegreesTrue'): diff += 1
print('frames differing between base and lidar:', diff)
for n, p in (('base', base), ('lidar', lidar)):
    rngs = []
    for k, h in p['holes'].items():
        t = h.get('terrain')
        raw = zlib.decompress(base64.b64decode(t['valuesBase64'])); v = [x for x in struct.unpack('<%dH' % (len(raw)//2), raw) if x != 65535]
        rngs.append((t['elevationOffsetFt'] + min(v)/10, t['elevationOffsetFt'] + max(v)/10, t.get('source'), t.get('runtimeSpacingYds')))
    print(n, 'terrain ft lo', round(min(r[0] for r in rngs)), 'hi', round(max(r[1] for r in rngs)), set((r[2], r[3]) for r in rngs))
if green:
    gm = [h['greenSummary']['meanElevationFt'] for h in green['holes'].values() if h.get('greenSummary')]
    print('greens', len(gm), 'mean ft', round(sum(gm)/len(gm)), 'courseId', green.get('courseId'))
print('enrichment', json.dumps(lidar.get('enrichment')))
