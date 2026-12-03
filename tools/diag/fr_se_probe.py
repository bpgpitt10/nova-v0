"""Throwaway: can the loader read France (IGN) and Sweden (Lantmateriet) 1 m terrain?"""
import json, re, time, urllib.parse, urllib.request
import numpy as np, rasterio
from pyproj import Transformer

UA = {'User-Agent': 'the-looper-course-loader/1.0'}


def get(url, timeout=120, show=300):
    t0 = time.time()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
            body = r.read()
            print(f'  {r.status} {r.headers.get("Content-Type")} {len(body)} B {time.time()-t0:.1f}s')
            return r.headers.get('Content-Type') or '', body
    except urllib.error.HTTPError as e:
        print(f'  HTTP {e.code} {e.read()[:show]!r}')
    except Exception as e:
        print('  failed', e)
    return '', b''


def stats(body, label):
    p = f'/tmp/{label}.tif'
    open(p, 'wb').write(body)
    try:
        with rasterio.open(p) as s:
            a = s.read(1, masked=True).astype('float64').filled(np.nan)
            a[(a < -1000) | (a > 9000)] = np.nan
            print(f'  {label}: crs {s.crs} res {s.res} {s.width}x{s.height} dtype {s.dtypes[0]} nodata {s.nodata} '
                  f'valid {np.isfinite(a).mean():.1%} {np.nanmin(a):.2f}..{np.nanmax(a):.2f}')
    except Exception as e:
        print('  not a raster', e, body[:200])


# ---------- France: Evian ----------
lat, lon = 46.392, 6.581
x, y = Transformer.from_crs('EPSG:4326', 'EPSG:2154', always_xy=True).transform(lon, lat)
x0, y0, x1, y1 = int(x - 250), int(y - 250), int(x + 250), int(y + 250)
print('== IGN capabilities')
for svc, url in [('wms-r', 'https://data.geopf.fr/wms-r/wms?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.3.0'),
                 ('wcs', 'https://data.geopf.fr/wcs?SERVICE=WCS&REQUEST=GetCapabilities&VERSION=2.0.1')]:
    print(svc)
    _, body = get(url, timeout=180)
    names = sorted(set(re.findall(r'<(?:Name|wcs:CoverageId)>([^<]*(?:ELEVATION|MNT|ALTI)[^<]*)<', body.decode('utf8', 'replace'))))
    print('  layers:', names[:40])
for layer in ['ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES', 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93',
              'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE']:
    print('== WMS GetMap geotiff', layer)
    q = {'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetMap', 'LAYERS': layer, 'STYLES': '',
         'CRS': 'EPSG:2154', 'BBOX': f'{x0},{y0},{x1},{y1}', 'WIDTH': 500, 'HEIGHT': 500, 'FORMAT': 'image/geotiff'}
    kind, body = get('https://data.geopf.fr/wms-r/wms?' + urllib.parse.urlencode(q), timeout=180)
    if 'tif' in kind:
        stats(body, 'fr-' + layer[:20])
    print('== WCS GetCoverage', layer)
    q = [('SERVICE', 'WCS'), ('VERSION', '2.0.1'), ('REQUEST', 'GetCoverage'), ('COVERAGEID', layer),
         ('FORMAT', 'image/tiff'), ('SUBSET', f'x({x0},{x1})'), ('SUBSET', f'y({y0},{y1})')]
    kind, body = get('https://data.geopf.fr/wcs?' + urllib.parse.urlencode(q), timeout=180)
    if 'tif' in kind:
        stats(body, 'frwcs-' + layer[:20])

# ---------- Sweden: Vallda ----------
print('== Lantmateriet STAC')
_, body = get('https://api.lantmateriet.se/stac-hojd/v1/', show=500)
try:
    root = json.loads(body)
    print('  links', [(l.get('rel'), l.get('href')) for l in root.get('links', [])][:12])
except Exception as e:
    print('  ', e)
_, body = get('https://api.lantmateriet.se/stac-hojd/v1/collections', show=500)
try:
    cols = json.loads(body).get('collections', [])
    print('  collections', [(c.get('id'), c.get('title'), (c.get('license'))) for c in cols])
except Exception as e:
    print('  ', e)
lat, lon = 57.4717, 12.0099
_, body = get(f'https://api.lantmateriet.se/stac-hojd/v1/search?bbox={lon-0.01},{lat-0.01},{lon+0.01},{lat+0.01}&limit=5', show=500)
try:
    feats = json.loads(body).get('features', [])
    for f in feats:
        print('  item', f.get('id'), f.get('collection'), {k: (v.get('href'), v.get('type')) for k, v in (f.get('assets') or {}).items()})
    for f in feats:
        for k, v in (f.get('assets') or {}).items():
            if 'tif' in (v.get('type') or v.get('href') or ''):
                print('  try asset', v['href'])
                kind, b = get(v['href'], show=300)
                if 'tif' in kind or b[:2] in (b'II', b'MM'):
                    stats(b, 'se-asset')
                raise SystemExit
except SystemExit:
    pass
except Exception as e:
    print('  ', e)
