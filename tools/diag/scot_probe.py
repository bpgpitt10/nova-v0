"""Throwaway: Scotland bucket layout — programmes, DTM/DSM folders, tile names in square NO."""
import re, urllib.parse, urllib.request
B = 'https://srsp-open-data.s3.eu-west-2.amazonaws.com/'

def ls(prefix, delim='/'):
    keys, dirs, token = [], [], None
    while True:
        q = {'list-type': '2', 'prefix': prefix, 'delimiter': delim, 'max-keys': '1000'}
        if token: q['continuation-token'] = token
        x = urllib.request.urlopen(B + '?' + urllib.parse.urlencode(q), timeout=60).read().decode()
        keys += re.findall(r'<Key>([^<]+)</Key>', x)
        dirs += re.findall(r'<CommonPrefixes><Prefix>([^<]+)</Prefix>', x)
        m = re.search(r'<NextContinuationToken>([^<]+)<', x)
        if not m: return keys, dirs
        token = m.group(1)

_, top = ls('lidar/')
print('lidar/:', top)
progs = []
for t in top:
    _, sub = ls(t)
    print(t, '->', sub)
    if any(s.endswith('/dtm/') for s in sub):
        progs.append(t)
    else:
        for s in sub:
            _, sub2 = ls(s)
            print('   ', s, '->', sub2)
            if any(x.endswith('/dtm/') for x in sub2):
                progs.append(s)
print('programmes with dtm:', progs)
for p in progs:
    for kind in ('dtm', 'dsm'):
        _, d = ls(f'{p}{kind}/')
        print(p, kind, d)
        for dd in d:
            _, d2 = ls(dd)
            for g in d2 or [dd]:
                k, _ = ls(g + 'NO', delim='')
                print('    ', g, 'NO tiles', len(k), [x.rsplit('/', 1)[1] for x in k[:3]])
