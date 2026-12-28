#!/usr/bin/env python3
"""Work the one-click course-load queue (Supabase public.course_load_requests).

Run by .github/workflows/course-load-worker.yml on a checkout of the
production branch. For each queued request, oldest first:
  1. mark it running and report every stage as it starts (the Load page
     shows "Loading - stage N of 8");
  2. run load_course.load_one (find -> import -> OSM -> DEM -> LiDAR -> trees
     -> LiDAR package), which fails closed;
  3. on success publish it: upload the package files to the public Supabase
     storage bucket `course-packages` and write its `loaded_courses` row, which
     every Looper app reads at start (no site redeploy), then mark it "ready".
     PUBLISH_MODE=git (or a storage failure) falls back to the old path: commit
     the course to the production branch, wait for thelooper.golf to serve it;
  4. on failure mark it "failed" with the stage and the last log lines.

Needs SUPABASE_SECRET_KEY (a service-role secret key). Without it the worker
logs that and exits successfully, so the schedule stays quiet.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import load_course  # noqa: E402

ROOT = load_course.ROOT
SUPABASE_URL = os.environ.get('SUPABASE_URL') or 'https://kdjfdchzfemjpmaqpobn.supabase.co'
SITE_URL = os.environ.get('LOOPER_SITE_URL') or 'https://thelooper.golf'
PUBLISH_BRANCH = os.environ.get('PUBLISH_BRANCH') or 'web-alpha-mishits'
MAX_PER_RUN = int(os.environ.get('MAX_LOADS_PER_RUN') or 3)
PUBLISH_MODE = (os.environ.get('PUBLISH_MODE') or 'storage').strip().lower()
BUCKET = 'course-packages'
PACKAGE_FILES = ('course-v1.json', 'course-v1-lidar.json', 'green-detail-v1.json')
STOP_WORDS = {'the', 'golf', 'club', 'course', 'country', 'links', 'resort', 'at', 'of', 'and', 'gc', 'cc'}


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def rest(method: str, path: str, body: dict | None = None, key: str | None = None):
    req = urllib.request.Request(
        f'{SUPABASE_URL}/rest/v1/{path}',
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={'apikey': key, 'Content-Type': 'application/json', 'Prefer': 'return=representation'},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else None


def crosswalk_update(report: dict) -> dict | None:
    """What a successful load says about its GSPro course's crosswalk row: the outline that really
    loaded and where it is. The crosswalk's coordinates come from the GSPro course listing and can be
    km off (Dunes West 15 km), so after one load they are right for the next one."""
    osm, center = report.get('osmCourse') or {}, report.get('center') or {}
    if osm.get('type') not in ('way', 'relation') or not osm.get('id') or center.get('lat') is None:
        return None
    return {'osm_type': osm['type'], 'osm_id': osm['id'], 'osm_name': osm.get('name') or None,
            'lat': center['lat'], 'lon': center['lon'], 'distance_m': 0, 'status': 'matched',
            'verified': True, 'updated_at': now()}


def record_in_crosswalk(request: dict, report: dict, key: str) -> None:
    """Best effort: a crosswalk write must never fail a load that worked."""
    gspro_key = request.get('gspro_course_key')
    body = crosswalk_update(report)
    if not gspro_key or not body:
        return
    try:
        keys = urllib.parse.quote('{"' + gspro_key.replace('\\', '\\\\').replace('"', '\\"') + '"}')
        rows = rest('PATCH', f'course_crosswalk?gspro_keys=cs.{keys}', body, key) or []
        print(f"crosswalk: {gspro_key} -> {body['osm_type']} {body['osm_id']} ({len(rows)} row(s))", flush=True)
    except Exception as error:  # noqa: BLE001
        print(f'crosswalk update skipped: {error}', flush=True)


# Course names compared the way the site does (src/courseLoading/courseNameMatch.ts).
MATCH_FILLER_WORDS = {'the', 'golf', 'club', 'course', 'courses', 'country', 'cc', 'gc', 'links', 'resort', 'at', 'and', 'of'}
# One GSPro course on the outline: its name must match the loaded course's (same name, or one contains the other).
CROSSWALK_NAME_MATCH = 0.8
# Several GSPro courses share the outline (Streamsong Red and Blue, Oakland Hills South and North):
# only one named exactly like the loaded course. "Links" is a filler word, so RTJ Grand National's
# Links Course "contains" its Lake Course; only an exact match tells them apart.
CROSSWALK_SHARED_OUTLINE_MATCH = 1.0


def match_tokens(name: str) -> list[str]:
    text = unicodedata.normalize('NFKD', name or '').lower()
    text = re.sub(r"['\u2019`]", '', text)
    text = re.sub(r'[^a-z0-9]+', ' ', text)
    return [word for word in text.split(' ') if word and word not in MATCH_FILLER_WORDS]


def course_name_match_score(candidate: str, target: str) -> float:
    """1 = same name, 0.8 = one name contains the other, otherwise word overlap."""
    a, b = match_tokens(candidate), match_tokens(target)
    if not a or not b:
        return 0.0
    joined_a, joined_b = ''.join(a), ''.join(b)
    if joined_a == joined_b:
        return 1.0
    if joined_a in joined_b or joined_b in joined_a:
        return 0.8
    shared = sum(1 for word in b if word in set(a))
    return shared / len(set(a) | set(b))


def crosswalk_keys_for_name(rows: list[dict], course_name: str) -> list[str]:
    """The GSPro keys of the crosswalk rows on this outline that are this course, by name."""
    need = CROSSWALK_SHARED_OUTLINE_MATCH if len(rows) > 1 else CROSSWALK_NAME_MATCH
    keys: list[str] = []
    for row in rows:
        if course_name_match_score(row.get('name') or '', course_name) < need:
            continue
        for value in [*(row.get('gspro_keys') or []), row.get('gspro_folder')]:
            if isinstance(value, str) and value.strip():
                keys.append(value.strip())
    return list(dict.fromkeys(keys))


def crosswalk_keys_for_outline(request: dict, course_name: str, key: str) -> list[str]:
    """GSPro keys for a course loaded by name: the crosswalk's matched rows on the same map outline
    whose name agrees (27 Nov: Wildwood Green loaded by name search never got WildwoodGreen_GSP, so its
    rounds ran without the map). Best effort: a lookup failure never fails a load that worked."""
    osm_type, osm_id = request.get('osm_type'), request.get('osm_id')
    if osm_type not in ('way', 'relation') or not osm_id or not course_name:
        return []
    try:
        rows = rest('GET', 'course_crosswalk?select=name,gspro_keys,gspro_folder&status=eq.matched'
                    f'&osm_type=eq.{osm_type}&osm_id=eq.{int(osm_id)}', key=key) or []
        keys = crosswalk_keys_for_name(rows, course_name)
    except Exception as error:  # noqa: BLE001
        print(f'crosswalk lookup skipped: {error}', flush=True)
        return []
    if rows:
        print(f"crosswalk: {osm_type} {osm_id} has {len(rows)} GSPro course(s); linked {keys or 'none'}", flush=True)
    return keys


# GSPro's own course names (players' installed-course lists, public.gspro_library), compared the
# way the site does (src/courseGeometry/gsproCourseNames.ts): exact names only, in the same place.
PLACE_ABBREVIATIONS = {
    'al': 'alabama', 'ak': 'alaska', 'az': 'arizona', 'ar': 'arkansas', 'ca': 'california', 'co': 'colorado',
    'ct': 'connecticut', 'de': 'delaware', 'fl': 'florida', 'ga': 'georgia', 'hi': 'hawaii', 'id': 'idaho',
    'il': 'illinois', 'in': 'indiana', 'ia': 'iowa', 'ks': 'kansas', 'ky': 'kentucky', 'la': 'louisiana',
    'me': 'maine', 'md': 'maryland', 'ma': 'massachusetts', 'mi': 'michigan', 'mn': 'minnesota',
    'ms': 'mississippi', 'mo': 'missouri', 'mt': 'montana', 'ne': 'nebraska', 'nv': 'nevada',
    'nh': 'new hampshire', 'nj': 'new jersey', 'nm': 'new mexico', 'ny': 'new york', 'nc': 'north carolina',
    'nd': 'north dakota', 'oh': 'ohio', 'ok': 'oklahoma', 'or': 'oregon', 'pa': 'pennsylvania',
    'ri': 'rhode island', 'sc': 'south carolina', 'sd': 'south dakota', 'tn': 'tennessee', 'tx': 'texas',
    'ut': 'utah', 'vt': 'vermont', 'va': 'virginia', 'wa': 'washington', 'wv': 'west virginia',
    'wi': 'wisconsin', 'wy': 'wyoming', 'dc': 'district of columbia',
    'on': 'ontario', 'bc': 'british columbia', 'ab': 'alberta', 'qc': 'quebec', 'ns': 'nova scotia',
    'nb': 'new brunswick', 'mb': 'manitoba', 'sk': 'saskatchewan', 'pe': 'prince edward island',
    'nl': 'newfoundland and labrador',
}
PLACE_FILLER = {'usa', 'us', 'united', 'states', 'america', 'of', 'the', 'and', 'canada', 'uk', 'kingdom',
                'county', 'island'}


def gspro_name(value: str) -> str:
    """Normalized the way the site's course catalog normalizes names."""
    return re.sub(r'[^a-z0-9]+', ' ', (value or '').strip().lower().replace('&', 'and')).strip()


def place_words(location: str | None) -> set[str]:
    words: set[str] = set()
    for part in (location or '').split(','):
        normalized = gspro_name(part)
        if not normalized:
            continue
        for word in PLACE_ABBREVIATIONS.get(normalized, normalized).split(' '):
            if len(word) > 1 and word not in PLACE_FILLER:
                words.add(word)
    return words


def same_place(a: str | None, b: str | None) -> bool:
    """False only when both places are known and share no word."""
    left, right = place_words(a), place_words(b)
    return not left or not right or bool(left & right)


def library_keys_for_name(rows: list[dict], names: list[str], location: str | None) -> list[str]:
    """GSPro keys whose GSPro name is exactly one of the loaded course's names, in the same place.
    Exact only: looser name matches linked the wrong course 6 times in 9 on the players' libraries
    (Pinehurst 8 -> Pinehurst No. 2, Sand Valley -> Mammoth Dunes)."""
    wanted = {gspro_name(name) for name in names if gspro_name(name)}
    keys: list[str] = []
    for row in rows:
        course_key = str(row.get('course_key') or '').strip()
        if not course_key or gspro_name(row.get('course_name') or '') not in wanted:
            continue
        if not same_place(row.get('location'), location):
            continue
        keys.append(course_key)
    return list(dict.fromkeys(keys))


def library_keys_for_course(slug: str, names: list[str], location: str | None, key: str) -> list[str]:
    """GSPro keys for a loaded course from the players' own GSPro course lists, by GSPro's name
    (6 Dec: Bond Head North was loaded by name search while the player had `BondHeadNorth`, named
    "The Club at Bond Head - North", installed; the crosswalk didn't know it, so the round ran
    without the map). A key another loaded course already has is left there. Best effort."""
    names = [name for name in names if gspro_name(name)]
    if not names:
        return []
    try:
        rows: list[dict] = []
        for name in names:
            words = sorted(gspro_name(name).split(' '), key=len, reverse=True)
            pattern = urllib.parse.quote(f'*{words[0]}*')
            rows += rest('GET', f'gspro_library?select=course_key,course_name,location&course_name=ilike.{pattern}'
                         '&limit=500', key=key) or []
        keys = library_keys_for_name(rows, names, location)
        kept: list[str] = []
        for course_key in keys:
            quoted = urllib.parse.quote('{"' + course_key.replace('\\', '\\\\').replace('"', '\\"') + '"}')
            other = [
                row for table in ('loaded_courses', 'loaded_course_areas')
                for row in (rest('GET', f'{table}?select=slug&gspro_aliases=cs.{quoted}', key=key) or [])
                if row.get('slug') != slug
            ]
            if other:
                print(f"gspro library: {course_key} is already {other[0]['slug']}; not added", flush=True)
                continue
            kept.append(course_key)
    except Exception as error:  # noqa: BLE001
        print(f'gspro library lookup skipped: {error}', flush=True)
        return []
    if kept:
        print(f'gspro library: linked {kept} by GSPro course name', flush=True)
    return kept


def alias_names(aliases: list[str]) -> list[str]:
    """The aliases that are course names, not GSPro folder keys (keys have no spaces)."""
    return [alias for alias in aliases if ' ' in alias.strip()]


def name_regex(name: str) -> str:
    tokens = [t for t in re.findall(r"[A-Za-z0-9']+", name) if t.lower() not in STOP_WORDS]
    tokens = tokens[:2] or re.findall(r"[A-Za-z0-9']+", name)[:1]
    return '.*'.join(re.escape(t) for t in tokens)


def published(slug: str) -> bool:
    url = f'{SITE_URL}/course-geometry/{slug}/course-v1.json'
    try:
        with urllib.request.urlopen(urllib.request.Request(url, method='HEAD'), timeout=20) as resp:
            return resp.status == 200 and 'json' in (resp.headers.get('content-type') or '')
    except (urllib.error.URLError, TimeoutError):
        return False


def storage_upload(path: str, data: bytes, key: str) -> None:
    """Upload (or replace) one file in the course-packages bucket. Secret keys
    work in the apikey header alone; a legacy service-role JWT also needs it
    as the bearer token, so retry with that on a refusal."""
    url = f'{SUPABASE_URL}/storage/v1/object/{BUCKET}/{urllib.parse.quote(path)}'
    headers = {'apikey': key, 'Content-Type': 'application/json', 'x-upsert': 'true', 'Cache-Control': 'max-age=60'}
    last: Exception | None = None
    for extra in ({}, {'Authorization': f'Bearer {key}'}):
        try:
            req = urllib.request.Request(url, method='POST', data=data, headers={**headers, **extra})
            with urllib.request.urlopen(req, timeout=120) as resp:
                resp.read()
                return
        except urllib.error.HTTPError as error:
            last = RuntimeError(f'storage upload {path}: HTTP {error.code} {error.read()[:200]!r}')
            if error.code not in (400, 401, 403):
                break
    raise last or RuntimeError(f'storage upload {path} failed')


def public_url(path: str) -> str:
    return f'{SUPABASE_URL}/storage/v1/object/public/{BUCKET}/{path}'


def hole_headings(slug: str) -> list | None:
    """Tee-to-green true headings per hole, from the validation manifest."""
    path = ROOT / 'artifacts' / 'course-geometry' / slug / 'validation-v1.json'
    try:
        manifest = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    headings: list = [None] * 18
    for hole in manifest.get('holes') or []:
        try:
            number, heading = int(hole.get('hole')), float(hole.get('headingDegreesTrue'))
        except (TypeError, ValueError):
            continue
        if 1 <= number <= 18:
            headings[number - 1] = round(heading, 2)
    return headings if any(h is not None for h in headings) else None


def require_valid(path: Path) -> tuple[str, int]:
    """The package acceptance gate, at the last possible moment: a package with a
    hard failure is never uploaded. Returns (sha256, bytes) for the course row."""
    import validate_package  # noqa: PLC0415 - HERE is on sys.path
    report = validate_package.validate_file(path)
    if not report.ok:
        raise RuntimeError(f"{path.name} failed validation: {'; '.join(report.hard[:3])}")
    return report.facts['sha256'], report.facts['bytes']


def publish_to_storage(request: dict, slug: str, key: str) -> None:
    """Upload the package files and write the course's loaded_courses row."""
    receipt = json.loads((ROOT / 'artifacts' / 'course-geometry' / slug / 'runtime-ready-v1.json').read_text())
    if receipt.get('runtimeReady') is not True:
        raise RuntimeError('the runtime-ready receipt is not ready')
    folder = ROOT / 'public' / 'course-geometry' / slug
    if not (folder / 'course-v1.json').exists():
        raise RuntimeError('course-v1.json was not built')
    package_sha, package_bytes = require_valid(folder / 'course-v1.json')
    lidar_sha = require_valid(folder / 'course-v1-lidar.json')[0] if (folder / 'course-v1-lidar.json').exists() else None
    for name in PACKAGE_FILES:
        if (folder / name).exists():
            storage_upload(f'{slug}/{name}', (folder / name).read_bytes(), key)
    aliases = [str(a).strip() for a in receipt.get('gsproAliases') or [] if str(a).strip()]
    name = receipt.get('courseName') or request['course_name']
    location = receipt.get('location') or request.get('location') or ''
    aliases += crosswalk_keys_for_outline(request, name, key)
    aliases += library_keys_for_course(slug, [name, *alias_names(aliases)], location, key)
    row = {
        'slug': slug,
        'course_id': receipt['courseId'],
        'name': name,
        'location': location,
        'gspro_aliases': list(dict.fromkeys(aliases)),
        'package_url': public_url(f'{slug}/course-v1.json'),
        'lidar': lidar_trees(folder / 'course-v1-lidar.json'),
        'hole_headings': hole_headings(slug),
        'osm_type': request.get('osm_type'),
        'osm_id': request.get('osm_id'),
        'request_id': request.get('id'),
        'published_at': now(),
        'package_sha256': package_sha,
        'package_bytes': package_bytes,
        'lidar_sha256': lidar_sha,
    }
    req = urllib.request.Request(
        f'{SUPABASE_URL}/rest/v1/loaded_courses?on_conflict=slug', method='POST', data=json.dumps(row).encode(),
        headers={'apikey': key, 'Content-Type': 'application/json',
                 'Prefer': 'resolution=merge-duplicates,return=minimal'})
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()


def lidar_trees(path: Path) -> bool:
    """Enriched with LiDAR tree canopy (not just the map's woods)."""
    if not path.exists():
        return False
    try:
        return (json.loads(path.read_text()).get('enrichment') or {}).get('trees', 'lidar') == 'lidar'
    except ValueError:
        return False


def publish_area_to_storage(request: dict, slug: str, key: str) -> None:
    """Upload the course-area package and write its loaded_course_areas row."""
    path = ROOT / 'public' / 'course-geometry' / slug / 'course-area-v1.json'
    if not path.exists():
        raise RuntimeError('course-area-v1.json was not built')
    pkg = json.loads(path.read_text())
    storage_upload(f'{slug}/course-area-v1.json', path.read_bytes(), key)
    aliases = [str(a).strip() for a in pkg.get('gsproAliases') or [] if str(a).strip()]
    if request.get('gspro_course_key'):
        aliases.append(request['gspro_course_key'])
    name = pkg.get('courseName') or request['course_name']
    location = pkg.get('location') or request.get('location') or ''
    aliases += crosswalk_keys_for_outline(request, name, key)
    aliases += library_keys_for_course(slug, [name, *alias_names(aliases)], location, key)
    row = {
        'slug': slug,
        'course_id': pkg['courseId'],
        'name': name,
        'location': location,
        'gspro_aliases': list(dict.fromkeys(aliases)),
        'package_url': public_url(f'{slug}/course-area-v1.json'),
        'lidar': bool(pkg.get('enrichment')),
        'greens': len((pkg.get('area') or {}).get('greens') or []),
        'osm_type': request.get('osm_type'),
        'osm_id': request.get('osm_id'),
        'request_id': request.get('id'),
        'published_at': now(),
    }
    req = urllib.request.Request(
        f'{SUPABASE_URL}/rest/v1/loaded_course_areas?on_conflict=slug', method='POST', data=json.dumps(row).encode(),
        headers={'apikey': key, 'Content-Type': 'application/json',
                 'Prefer': 'resolution=merge-duplicates,return=minimal'})
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()


def loaded_row_exists(slug: str, key: str) -> bool:
    try:
        q = urllib.parse.quote(slug)
        return bool(rest('GET', f'loaded_courses?slug=eq.{q}&select=slug', key=key)) \
            or bool(rest('GET', f'loaded_course_areas?slug=eq.{q}&select=slug', key=key))
    except Exception:
        return False


def git(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(['git', *args], cwd=ROOT, text=True, capture_output=True)


def commit_course(slug: str, name: str) -> None:
    git('config', 'user.name', 'github-actions[bot]')
    git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com')
    paths = [f'public/course-geometry/{slug}', f'config/course-geometry/{slug}-v1.json',
             f'artifacts/course-geometry/{slug}', f'artifacts/course-load/{slug}', 'src/courseGeometry']
    git('add', '-A', *[p for p in paths if (ROOT / p).exists()])
    if git('diff', '--cached', '--quiet').returncode == 0:
        return
    msg = f'data(course-load): load {name} ({slug}) via one-click loader\n\nRun {os.environ.get("GITHUB_RUN_ID")}.'
    if git('commit', '-m', msg).returncode != 0:
        raise RuntimeError('git commit failed')
    for _ in range(3):
        if git('pull', '--rebase', 'origin', PUBLISH_BRANCH).returncode == 0 \
                and git('push', 'origin', f'HEAD:{PUBLISH_BRANCH}').returncode == 0:
            return
        time.sleep(10)
    raise RuntimeError('git push to the production branch failed')


def readable_reason(lines: list[str], limit: int = 400) -> str:
    """The line that says what went wrong, from its start (the page used to
    show the tail end of a long ValueError, cut mid-way)."""
    clean = [line.strip() for line in lines if line and line.strip()]
    for line in reversed(clean):
        if re.search(r"(\b\w*(Error|Exception)\b: |\bfailed\b)", line):
            return line if len(line) <= limit else line[: limit - 1] + '…'
    tail = ' | '.join(clean[-2:])
    return tail if len(tail) <= limit else '…' + tail[-(limit - 1):]


def reload_lidar_only(request: dict, slug: str, key: str) -> None:
    """Rebuild only a loaded course's LiDAR package (course-v1-lidar.json). The course itself
    (holes, greens, hole frames) is downloaded as published and left as it is, so fits saved on
    players' PCs keep lining up. Built for the 1,075 ft height cap (Dec 2026)."""
    rid = request['id']
    patch = lambda **fields: rest('PATCH', f'course_load_requests?id=eq.{rid}', fields, key)  # noqa: E731
    patch(status='running', slug=slug, started_at=now(), stage='find', stage_index=1,
          stage_count=len(load_course.STAGES))
    folder = ROOT / 'public' / 'course-geometry' / slug
    folder.mkdir(parents=True, exist_ok=True)
    for name in ('course-v1.json', 'green-detail-v1.json'):
        try:
            with urllib.request.urlopen(public_url(f'{slug}/{name}'), timeout=120) as resp:
                (folder / name).write_bytes(resp.read())
        except Exception:  # noqa: BLE001 - green detail is optional
            if name == 'course-v1.json':
                raise
    job = {
        'slug': slug, 'name': request['course_name'], 'location': request.get('location') or '',
        'lat': request['lat'], 'lon': request['lon'], 'nameRegex': name_regex(request['course_name']),
        'osmId': request.get('osm_id'), 'osmType': request.get('osm_type'),
        'gsproAliases': [request['gspro_course_key']] if request.get('gspro_course_key') else [],
        'reload': True,
    }
    report = load_course.load_one(
        job, skip_import=True, on_stage=lambda name, index, count: patch(stage=name, stage_index=index, stage_count=count))
    summary = {k: report.get(k) for k in ('ready', 'totalSeconds', 'stages', 'lidar', 'publishedBytes')}
    summary['reload'] = 'lidar-only'
    lidar = folder / 'course-v1-lidar.json'
    if not report['ready'] or not lidar.exists():
        failed = next((s for s in report['stages'] if not s['ok']), {})
        patch(status='failed', finished_at=now(), report=summary,
              error=f"{failed.get('stage', 'reload')} failed: {readable_reason(failed.get('error') or []) or 'see run log'}")
        return
    patch(status='publishing', stage='publish', report=summary)
    lidar_sha = require_valid(lidar)[0]
    storage_upload(f'{slug}/course-v1-lidar.json', lidar.read_bytes(), key)
    rest('PATCH', f'loaded_courses?slug=eq.{urllib.parse.quote(slug)}',
         {'lidar': lidar_trees(lidar), 'lidar_sha256': lidar_sha, 'published_at': now()}, key)
    patch(status='ready', stage=None, finished_at=now())
    print(f'reloaded {slug} (LiDAR package only)', flush=True)


def work(request: dict, key: str) -> None:
    rid = request['id']
    patch = lambda **fields: rest('PATCH', f'course_load_requests?id=eq.{rid}', fields, key)  # noqa: E731
    slug = request.get('slug') or load_course.slugify(request['course_name'])
    # A reload (report {"reload": true}, queued by hand) rebuilds a course that is already loaded,
    # e.g. the 16 whose heights were capped at 1,075 ft (Dec 2026). Loaded courses only: a course
    # built into the site is rebuilt through a pull request, never pushed straight to production.
    reload = bool((request.get('report') or {}).get('reload'))
    # {"mode": "area"} (queued by hand) loads a course as a map area on top of its full map: for one whose
    # full map doesn't line up with GSPro's file (The Sanctuary HD, 28 Dec). The site uses the area when a
    # course has both, and it takes its holes, tees and pins from the player's own GSPro file.
    as_area = (request.get('report') or {}).get('mode') == 'area' and not reload
    built_in = (ROOT / 'public' / 'course-geometry' / slug / 'course-v1-lidar.json').exists() and published(slug)
    if reload and not built_in and rest('GET', f'loaded_courses?slug=eq.{urllib.parse.quote(slug)}&select=slug', key=key):
        reload_lidar_only(request, slug, key)
        return
    if built_in or (loaded_row_exists(slug, key) and not reload and not as_area):
        patch(status='ready', slug=slug, finished_at=now(), stage=None,
              report={'note': 'already loaded'})
        return
    patch(status='running', slug=slug, started_at=now(), stage='find', stage_index=1,
          stage_count=len(load_course.STAGES))
    job = {
        'slug': slug,
        'name': request['course_name'],
        'location': request.get('location') or '',
        'lat': request['lat'],
        'lon': request['lon'],
        'nameRegex': name_regex(request['course_name']),
        'osmId': request.get('osm_id'),
        'osmType': request.get('osm_type'),
        'gsproAliases': [request['gspro_course_key']] if request.get('gspro_course_key') else [],
    }
    if as_area:
        job['mode'] = 'area'
        full = rest('GET', f'loaded_courses?slug=eq.{urllib.parse.quote(slug)}&select=course_id,gspro_aliases', key=key)
        if full:
            job['courseId'] = full[0].get('course_id') or None
            job['gsproAliases'] = list(dict.fromkeys([*job['gsproAliases'], *(full[0].get('gspro_aliases') or [])]))
    if reload:
        # Rebuilding a course area already loaded and checked: keep it an area, and skip the up-front
        # outline checks (Sand Hollow, Paiute and We-Ko-Pa's outlines hold more than one course).
        job['reload'] = True
        live = rest('GET', f'loaded_course_areas?slug=eq.{urllib.parse.quote(slug)}&select=slug,course_id,gspro_aliases',
                    key=key)
        if live:
            job['mode'] = 'area'
            # Keep the live course's identity: its course id (round history, saved fits) and every
            # GSPro name it already matches. A rebuild would otherwise take a new id from the
            # name and location, and only the names this request happens to carry.
            job['courseId'] = live[0].get('course_id') or None
            job['gsproAliases'] = list(dict.fromkeys([*job['gsproAliases'], *(live[0].get('gspro_aliases') or [])]))
    report = load_course.load_one(
        job, on_stage=lambda name, index, count: patch(stage=name, stage_index=index, stage_count=count))
    summary = {k: report.get(k) for k in ('ready', 'totalSeconds', 'stages', 'osmCourse', 'center', 'lidar', 'publishedBytes',
                                           'mode', 'errorCode', 'errorMessage', 'osmCounts', 'courseChoices')}
    if not report['ready']:
        failed = next((s for s in report['stages'] if not s['ok']), {})
        tail = readable_reason(failed.get('error') or [])
        # A known reason reads as plain words on the site; anything else keeps the stage and its error.
        patch(status='failed', finished_at=now(), report=summary,
              error=report.get('errorMessage') or f"{failed.get('stage', 'load')} failed: {tail or 'see run log'}")
        return
    patch(status='publishing', stage='publish', report=summary)
    if report.get('mode') == 'area':
        # A whole-area package: storage only (the site's code has no place for it).
        publish_area_to_storage(request, slug, key)
        patch(status='ready', stage=None, finished_at=now())
        record_in_crosswalk(request, report, key)
        print(f'published {slug} (course area) to storage', flush=True)
        return
    if PUBLISH_MODE != 'git':
        try:
            publish_to_storage(request, slug, key)
            patch(status='ready', stage=None, finished_at=now())
            record_in_crosswalk(request, report, key)
            print(f'published {slug} to storage', flush=True)
            return
        except Exception as error:  # fall back to committing it
            print(f'storage publish failed ({error}); committing instead', flush=True)
    commit_course(slug, request['course_name'])
    deadline = time.time() + 15 * 60
    while time.time() < deadline and not published(slug):
        time.sleep(30)
    if published(slug):
        patch(status='ready', stage=None, finished_at=now())
        record_in_crosswalk(request, report, key)
    else:
        patch(status='failed', finished_at=now(),
              error='Loaded and committed, but thelooper.golf did not serve it within 15 minutes (check the Vercel deploy).')


def main() -> int:
    key = os.environ.get('SUPABASE_SECRET_KEY')
    if not key:
        print('SUPABASE_SECRET_KEY is not set; nothing to do.')
        return 0
    queued = rest('GET', 'course_load_requests?status=eq.queued&order=created_at.asc&limit='
                  + str(MAX_PER_RUN), key=key) or []
    print(f'{len(queued)} queued course load(s)')
    for request in queued:
        print(f"loading {request['course_name']} ({request['id']})", flush=True)
        try:
            work(request, key)
        except Exception as error:  # report, then continue with the next request
            try:
                rest('PATCH', f"course_load_requests?id=eq.{request['id']}",
                     {'status': 'failed', 'finished_at': now(), 'error': f'loader error: {error}'[:600]}, key)
            except Exception:
                pass
            print(f'failed: {error}', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
