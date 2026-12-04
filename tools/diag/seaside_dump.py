"""Throwaway: fetch the published Sea Island Seaside package and save it without terrain grids."""
import json, urllib.request, pathlib
url = 'https://kdjfdchzfemjpmaqpobn.supabase.co/storage/v1/object/public/course-packages/sea-island-seaside/course-v1.json'
d = json.loads(urllib.request.urlopen(url, timeout=120).read())
for h in (d['holes'].values() if isinstance(d['holes'], dict) else d['holes']):
    t = h.pop('terrain', None)
    if t:
        h['terrainSummary'] = {k: v for k, v in t.items() if not isinstance(v, str) or len(v) < 200}
out = pathlib.Path('diag-results'); out.mkdir(exist_ok=True)
(out / 'seaside-no-terrain.json').write_text(json.dumps(d))
print('holes', len(d['holes']))
