"""Throwaway (never merge): build a course with the canopy-height loader (nothing is published)
and report how tall its woods are. Course geometry only, no player data."""
import json, math, sys, time
from pathlib import Path

ROOT = Path.cwd()
STORE = 'https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages/{}/{}'
sys.path.insert(0, str(ROOT / 'tools' / 'course_model'))
import urllib.request  # noqa: E402
import load_course  # noqa: E402

slug = sys.argv[1]
job = json.loads((ROOT / 'tools/diag/reload_jobs.json').read_text())[slug]
live = json.loads(urllib.request.urlopen(STORE.format(slug, 'course-area-v1.json'), timeout=180).read())
lat0, lon0 = live['area']['coordinateFrame']['anchorLatLon']
request = {'slug': slug, 'name': job['name'], 'location': job['location'],
           'lat': job.get('lat', lat0), 'lon': job.get('lon', lon0), 'nameRegex': job['nameRegex'],
           'courseId': live['courseId'], 'gsproAliases': live.get('gsproAliases') or [],
           'mode': 'area', 'reload': True,
           **({'osmId': job['osmId'], 'osmType': job['osmType']} if job.get('osmId') else {})}
for attempt in range(3):
    report = load_course.load_one(dict(request))
    if report['ready']:
        break
    print('attempt failed', json.dumps([s.get('error') for s in report['stages'] if not s['ok']])[:300], flush=True)
    time.sleep(90)
pkg = json.loads((ROOT / 'public/course-geometry' / slug / 'course-area-v1.json').read_text())
ctx = pkg['area']['context']
rings, heights = ctx.get('woods') or [], ctx.get('woods-heights') or []
print(f'== {slug}: {len(rings)} woods rings, {len(heights)} heights, {sum(h is not None for h in heights)} known')

def area(r):
    return abs(sum(r[i][0] * r[(i + 1) % len(r)][1] - r[(i + 1) % len(r)][0] * r[i][1] for i in range(len(r)))) / 2

bands = [(0, 4, 'under 4 yd (12 ft)'), (4, 7, '4-7 yd'), (7, 12, '7-12 yd'), (12, 20, '12-20 yd'), (20, 99, '20 yd and up'), (None, None, 'unknown')]
tot = sum(area(r) for r in rings) or 1
for lo, hi, label in bands:
    sel = [area(r) for r, h in zip(rings, heights) if (h is None if lo is None else (h is not None and lo <= h < hi))]
    print(f'  {label}: {len(sel)} rings, {sum(sel) / tot:.0%} of woods area')
