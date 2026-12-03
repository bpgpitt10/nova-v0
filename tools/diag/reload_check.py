"""Throwaway (never merge): for one course, build its package with the NEW loader code and with the
OLD (production) package builder on the very same inputs, compare terrain cell for cell, compare with
the live package, back up the live package, and draw before/after terrain. Nothing is published."""
import base64, json, shutil, subprocess, sys, time, urllib.request, zlib
from pathlib import Path

import numpy as np

ROOT = Path.cwd()
OLD = Path('/tmp/old')  # worktree of web-alpha-mishits (production code)
STORE = 'https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages/{}/{}'
sys.path.insert(0, str(ROOT / 'tools' / 'course_model'))
import load_course  # noqa: E402

slug = sys.argv[1]
job = json.loads((ROOT / 'tools/diag/reload_jobs.json').read_text())[slug]
out = ROOT / 'out' / slug
out.mkdir(parents=True, exist_ok=True)
lines = []


def say(msg):
    print(msg, flush=True)
    lines.append(msg)


def fetch(s, name):
    with urllib.request.urlopen(STORE.format(s, name), timeout=180) as r:
        return r.read()


def grids(o, path=''):
    if isinstance(o, dict):
        if 'valuesBase64' in o and 'elevationOffsetFt' in o:
            yield path, o
        for k, v in o.items():
            yield from grids(v, f'{path}.{k}')
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from grids(v, f'{path}[{i}]')


def decode(t):
    raw = np.frombuffer(zlib.decompress(base64.b64decode(t['valuesBase64'])), dtype='<u2').reshape(t['height'], t['width'])
    return np.where(raw == t['nodata'], np.nan, raw / 10 + t['elevationOffsetFt'])


def spikes(z):
    v = z[np.isfinite(z)]
    return int((v < np.percentile(v, 1) - 100).sum()) if v.size > 10 else 0


def compare(label, a_pkg, b_pkg):
    ga, gb = list(grids(a_pkg)), list(grids(b_pkg))
    if len(ga) != len(gb):
        say(f'  {label}: {len(ga)} vs {len(gb)} terrain grids (different layout)')
        return
    same = total = moved = nan_diff = 0
    worst = 0.0
    shape_diff = 0
    for (_, ta), (_, tb) in zip(ga, gb):
        za, zb = decode(ta), decode(tb)
        if za.shape != zb.shape:
            shape_diff += 1
            continue
        both = np.isfinite(za) & np.isfinite(zb)
        total += za.size
        nan_diff += int((np.isfinite(za) != np.isfinite(zb)).sum())
        d = np.abs(za - zb)[both]
        same += int((d < 0.051).sum()) + int((~np.isfinite(za) & ~np.isfinite(zb)).sum())
        moved += int((d >= 0.051).sum())
        worst = max(worst, float(d.max()) if d.size else 0.0)
    say(f'  {label}: {len(ga)} grids, {total} cells: identical {same / max(total, 1):.4%}, '
        f'changed {moved}, empty-vs-filled {nan_diff}, biggest change {worst:.1f} ft'
        + (f', {shape_diff} grids differ in size' if shape_diff else ''))


def hillshade(z):
    zz = np.where(np.isfinite(z), z, np.nanmedian(z))
    gy, gx = np.gradient(zz)
    slope = np.pi / 2 - np.arctan(np.hypot(gx, gy) * 0.5)
    aspect = np.arctan2(-gx, gy)
    az, alt = np.radians(315), np.radians(45)
    hs = np.sin(alt) * np.sin(slope) + np.cos(alt) * np.cos(slope) * np.cos(az - aspect)
    return np.where(np.isfinite(z), hs, np.nan)


def picture(old_pkg, new_pkg, title):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    za, zb = decode(old_pkg['area']['terrain']), decode(new_pkg['area']['terrain'])
    fig, axes = plt.subplots(1, 2, figsize=(12, 6.4), dpi=110)
    for ax, z, pkg, head in ((axes[0], za, old_pkg, 'Live now'), (axes[1], zb, new_pkg, 'After reload')):
        lo, hi = np.nanpercentile(z, 1), np.nanpercentile(z, 99)
        ax.imshow(z, cmap='terrain', vmin=lo, vmax=hi, origin='lower')
        ax.imshow(hillshade(z), cmap='gray', alpha=0.45, origin='lower')
        res = pkg['area']['terrain'].get('sourceResolutionMeters')
        n = spikes(z)
        ax.set_title(f"{head}: {res:g} m data, {np.nanmin(z):.0f} to {np.nanmax(z):.0f} ft"
                     + (f"\n{n} spike cells (bad)" if n else '\nno spikes'), fontsize=11)
        ax.set_xticks([]); ax.set_yticks([])
    fig.suptitle(title, fontsize=14)
    fig.tight_layout()
    fig.savefig(out / f'{slug}.png')
    plt.close(fig)


def run_new(request, skip_import=False):
    for attempt in range(3):
        report = load_course.load_one(dict(request), skip_import=skip_import)
        if report['ready']:
            return report
        errs = json.dumps([s.get('error') for s in report['stages'] if not s['ok']])
        say(f'  new build attempt {attempt + 1} failed: {errs[:300]}')
        if 'overpass' not in errs.lower() and 'Bad Gateway' not in errs and 'Expecting value' not in errs:
            return report
        time.sleep(90)
    return report


kind = job['kind']
say(f'== {slug} ({kind})')
if kind.startswith('area'):
    live_bytes = fetch(slug, 'course-area-v1.json')
    (out / 'backup').mkdir(exist_ok=True)
    (out / 'backup' / f'{slug}--course-area-v1.json').write_bytes(live_bytes)
    for extra in job.get('alsoBackup') or []:
        (out / 'backup' / f'{extra}--course-area-v1.json').write_bytes(fetch(extra, 'course-area-v1.json'))
    live = json.loads(live_bytes)
    lat0, lon0 = live['area']['coordinateFrame']['anchorLatLon']
    request = {'slug': slug, 'name': job['name'], 'location': job['location'],
               'lat': job.get('lat', lat0), 'lon': job.get('lon', lon0), 'nameRegex': job['nameRegex'],
               'courseId': live['courseId'], 'gsproAliases': live.get('gsproAliases') or [],
               'mode': 'area', 'reload': True,
               **({'osmId': job['osmId'], 'osmType': job['osmType']} if job.get('osmId') else {})}
    report = run_new(request)
    new_path = ROOT / 'public/course-geometry' / slug / 'course-area-v1.json'
    if not report['ready'] or not new_path.exists():
        say('  NEW BUILD FAILED'); (out / 'summary.txt').write_text('\n'.join(lines) + '\n'); sys.exit(0)
    find = next(s for s in report['stages'] if s['stage'] == 'find')
    bbox = json.loads((ROOT / '.tmp/course-load' / slug / 'model/course-bbox.json').read_text())
    say(f"  terrain source: {bbox['demProvider']}; validate ok: {report['stages'][-1]['ok']}")
    new = json.loads(new_path.read_text())
    # Same inputs, production package builder.
    old_build = out / 'old-code.json'
    cfg = json.loads((ROOT / 'config/course-geometry' / f'{slug}-v1.json').read_text())
    subprocess.run([sys.executable, str(OLD / 'tools/course_model/build_area_package.py'),
                    '--model-dir', str(ROOT / '.tmp/course-load' / slug / 'model'), '--out', str(old_build),
                    '--course-id', cfg['courseId'], '--course-name', cfg['courseName'],
                    '--location', cfg.get('location') or '', '--slug', slug,
                    *[a for al in cfg.get('gsproAliases') or [] for a in ('--alias', al)]], check=True)
    oldc = json.loads(old_build.read_text())
    compare('new code vs production code, same inputs', oldc, new)
    say(f"  spike cells: live {spikes(decode(live['area']['terrain']))}, production code {spikes(decode(oldc['area']['terrain']))}, "
        f"new code {spikes(decode(new['area']['terrain']))}")
    say(f"  greens: live {len(live['area']['greens'])}, new {len(new['area']['greens'])}; "
        f"courseId kept: {new['courseId'] == live['courseId']}; aliases kept: {set(live.get('gsproAliases') or []) <= set(new.get('gsproAliases') or [])}")
    compare('new vs live', live, new)
    picture(live, new, job['name'])
    old_build.unlink()
else:  # holes course, rebuilt like a reload: published course kept, LiDAR package rebuilt
    folder = ROOT / 'public/course-geometry' / slug
    folder.mkdir(parents=True, exist_ok=True)
    for name in ('course-v1.json', 'green-detail-v1.json', 'course-v1-lidar.json'):
        try:
            data = fetch(slug, name)
        except Exception:
            continue
        (folder / name).write_bytes(data) if name != 'course-v1-lidar.json' else (out / 'live-lidar.json').write_bytes(data)
    request = {'slug': slug, 'name': job['name'], 'location': job['location'], 'lat': job['lat'], 'lon': job['lon'],
               'nameRegex': job['nameRegex'], 'osmId': job['osmId'], 'osmType': job['osmType'], 'reload': True}
    report = run_new(request, skip_import=True)
    new_path = folder / 'course-v1-lidar.json'
    if not report['ready'] or not new_path.exists():
        say('  NEW BUILD FAILED'); (out / 'summary.txt').write_text('\n'.join(lines) + '\n'); sys.exit(0)
    new = json.loads(new_path.read_text())
    old_build = out / 'old-code.json'
    subprocess.run([sys.executable, str(OLD / 'tools/course_model/build_enriched_package.py'),
                    '--package', str(folder / 'course-v1.json'), '--model-dir', str(ROOT / '.tmp/course-load' / slug / 'model'),
                    '--out', str(old_build)], check=True)
    compare('new code vs production code, same inputs', json.loads(old_build.read_text()), new)
    if (out / 'live-lidar.json').exists():
        live = json.loads((out / 'live-lidar.json').read_text())
        compare('new vs live (data sources may have moved since it was built)', live, new)
        (out / 'live-lidar.json').unlink()
    old_build.unlink()
(out / 'summary.txt').write_text('\n'.join(lines) + '\n')
