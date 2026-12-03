"""Rebuild only the LiDAR package (course-v1-lidar.json) of built-in courses whose heights were
capped at 1,075 ft (Dec 2026). The course itself (holes, greens, frames) is untouched: the import
stage is skipped and only osm/dem/lidar/trees/enrich/validate run with the fixed height grids."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'course_model'))
import load_course  # noqa: E402

# These courses are already loaded and checked: the up-front outline checks (e.g. Payne's Valley's
# outline also holds Big Cedar's other courses) don't apply to a LiDAR-only rebuild.
load_course.early_reject = lambda bbox: None

failed = []
for slug in sys.argv[1:]:
    config = json.loads((ROOT / 'config' / 'course-geometry' / f'{slug}-v1.json').read_text())
    lat, lon = config['osmCenter']
    request = {
        'slug': slug, 'name': config['courseName'], 'location': config.get('location') or '',
        'courseId': config['courseId'], 'gsproAliases': config.get('gsproAliases') or [],
        'lat': lat, 'lon': lon, 'radiusM': 4000,
        'osmId': config['osmCourseElement']['id'], 'osmType': config['osmCourseElement']['type'],
        'nameRegex': '.',
    }
    report = load_course.load_one(request, skip_import=True)
    stages = [(s['stage'], s['ok']) for s in report.get('stages', [])]
    print(f'{slug}: ready={report.get("ready")} stages={stages}', flush=True)
    for s in report.get('stages', []):
        if not s['ok']:
            print('\n'.join(s.get('error') or [])[-3000:], flush=True)
    if not report.get('ready'):
        failed.append(slug)
sys.exit(1 if failed else 0)
