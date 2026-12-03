"""Throwaway: Scottish public LiDAR on AWS (srsp-open-data): layout, and coverage at St Andrews and Carnoustie."""
import re, time, urllib.parse, urllib.request
import numpy as np, rasterio
from pyproj import Transformer

B = 'https://srsp-open-data.s3.eu-west-2.amazonaws.com/'


def ls(prefix, delim='/', limit=1000):
    keys, dirs, token = [], [], None
    while True:
        q = {'list-type': '2', 'prefix': prefix, 'delimiter': delim, 'max-keys': '1000'}
        if token:
            q['continuation-token'] = token
        x = urllib.request.urlopen(B + '?' + urllib.parse.urlencode(q), timeout=60).read().decode()
        keys += re.findall(r'<Key>([^<]+)</Key>', x)
        dirs += re.findall(r'<Prefix>([^<]+)</Prefix>', x)[1:]
        m = re.search(r'<NextContinuationToken>([^<]+)<', x)
        if not m or len(keys) >= limit:
            return keys, dirs
        token = m.group(1)


k, d = ls('')
print('top:', d, k[:5])
for top in d:
    k2, d2 = ls(top)
    print(top, '->', d2[:20], k2[:3])
    for sub in d2[:12]:
        k3, d3 = ls(sub)
        print('  ', sub, '->', d3[:12], k3[:3])

to_bng = Transformer.from_crs('EPSG:4326', 'EPSG:27700', always_xy=True)
courses = {'st-andrews-old': (56.343, -2.803), 'carnoustie': (56.4975, -2.72)}
# Find every DTM GeoTIFF in square NO (both courses) across the bucket.
all_keys, _ = ls('', delim='', limit=200000)
print('total keys', len(all_keys))
dtm = [x for x in all_keys if re.search(r'dtm', x, re.I) and x.lower().endswith('.tif') and re.search(r'NO\d', x, re.I)]
print('NO dtm tifs', len(dtm), dtm[:10])
for name, (lat, lon) in courses.items():
    x, y = to_bng.transform(lon, lat)
    print('==', name, round(x), round(y))
    hits = 0
    for key in dtm:
        try:
            with rasterio.open('/vsicurl/' + B + key) as s:
                l, b, r, t = s.bounds
                if not (l <= x <= r and b <= y <= t):
                    continue
                hits += 1
                win = s.window(x - 600, y - 600, x + 600, y + 600)
                a = s.read(1, window=win, masked=True, boundless=True).astype('float64').filled(np.nan)
                a[(a < -100) | (a > 2000)] = np.nan
                print(f'  {key}: res {s.res} valid {np.isfinite(a).mean():.0%} {np.nanmin(a):.1f}..{np.nanmax(a):.1f}')
        except Exception as e:
            pass
    print('  tiles covering:', hits)
