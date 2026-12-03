"""Throwaway: compare dry-run England 1 m area packages with the published 30 m ones (course data only)."""
import base64, json, urllib.request, zlib
from pathlib import Path
import numpy as np

PUB = 'https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages/{}/course-area-v1.json'


def grid(pkg):
    t = pkg['area']['terrain']
    raw = np.frombuffer(zlib.decompress(base64.b64decode(t['valuesBase64'])), dtype='<u2').reshape(t['height'], t['width'])
    z = np.where(raw == t['nodata'], np.nan, raw / 10 + t['elevationOffsetFt'])
    return t, z


def stats(z):
    v = z[np.isfinite(z)]
    low = int((v < -50).sum())
    rough = np.nanmean(np.abs(np.diff(z, axis=1)))
    return f'{v.min():.1f}-{v.max():.1f} ft, valid {np.isfinite(z).mean():.0%}, step-to-step {rough:.2f} ft, cells below -50 ft: {low}'


for slug in ['royal-birkdale', 'royal-liverpool', 'royal-lytham', 'royal-st-georges']:
    rep = Path(f'artifacts/course-load/{slug}/load-report.json')
    reps = list(Path(f'artifacts/course-load/{slug}').glob('*.json'))
    print('==', slug)
    for r in reps:
        try:
            d = json.loads(r.read_text())
        except Exception:
            continue
        if 'stages' in d:
            for s in d['stages']:
                print('  ', s.get('stage'), 'ok' if s.get('ok') else 'FAILED', s.get('seconds'), (s.get('note') or '')[:110], (str(s.get('error') or ''))[:300])
    new_path = Path(f'public/course-geometry/{slug}/course-area-v1.json')
    if not new_path.exists():
        print('  no new package')
        continue
    new = json.loads(new_path.read_text())
    tn, zn = grid(new)
    print('   new:', tn['note'], '|', stats(zn), '| trees:', (new.get('enrichment') or {}).get('trees'))
    try:
        old = json.loads(urllib.request.urlopen(PUB.format(slug), timeout=120).read())
        to, zo = grid(old)
        print('   old:', to['note'], '|', stats(zo))
        if zo.shape == zn.shape:
            d = zn - zo
            print(f'   new - old: median {np.nanmedian(d):+.1f} ft, middle 90% {np.nanpercentile(d, 5):+.1f} to {np.nanpercentile(d, 95):+.1f} ft')
        else:
            print('   grids differ in shape', zo.shape, zn.shape)
        print('   greens new/old:', len(new['area']['greens']), len(old['area']['greens']))
    except Exception as exc:
        print('   old package not read:', exc)
