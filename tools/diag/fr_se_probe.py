"""Throwaway: Sweden's DTM asset without a login; France block size limit."""
import time, urllib.parse, urllib.request
from pyproj import Transformer
UA = {'User-Agent': 'the-looper-course-loader/1.0'}

def get(url, timeout=180):
    t0 = time.time()
    try:
        req = urllib.request.Request(url, headers={**UA, 'Range': 'bytes=0-16383'})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            b = r.read()
            print(f'  {r.status} {r.headers.get("Content-Type")} {len(b)} B {time.time()-t0:.1f}s', b[:4])
    except urllib.error.HTTPError as e:
        print(f'  HTTP {e.code}', e.headers.get('WWW-Authenticate'), e.read()[:120])
    except Exception as e:
        print('  failed', e)

print('== Sweden DTM asset')
get('https://dl1.lantmateriet.se/hojd/data/grid/mhm/63_3/m637_32.tif')
get('https://dl1.lantmateriet.se/hojd/pub/grid/mhm/63_3/m637_32_info.json')
x, y = Transformer.from_crs('EPSG:4326', 'EPSG:2154', always_xy=True).transform(6.581, 46.392)
for size in (2000, 3000, 4096):
    print('== France block', size)
    q = {'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetMap', 'LAYERS': 'ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES',
         'STYLES': '', 'CRS': 'EPSG:2154', 'BBOX': f'{int(x)},{int(y)},{int(x)+size},{int(y)+size}',
         'WIDTH': size, 'HEIGHT': size, 'FORMAT': 'image/geotiff'}
    t0 = time.time()
    try:
        with urllib.request.urlopen(urllib.request.Request('https://data.geopf.fr/wms-r/wms?' + urllib.parse.urlencode(q), headers=UA), timeout=300) as r:
            b = r.read(); print(f'  {r.status} {r.headers.get("Content-Type")} {len(b)} B {time.time()-t0:.1f}s')
    except urllib.error.HTTPError as e:
        print(f'  HTTP {e.code}', e.read()[:300])
