#!/usr/bin/env python3
"""Fit Muni Golf world coordinates (cm) to a Looper course-area package (yd), 28 Nov 2026.

Usage: python tools/muni/fit_muni_world.py <course-area-v1.json> <muni-points.json> <fit-result.json>
muni-points: the round pins (round_sessions.snapshot pins[], every round) and Blue tee starts from
Muni storage.sqlite. Rigid fit (rotation + offset, optional mirror) of pin clusters to green centroids."""
import json, math, sys
import numpy as np
pkg = json.load(open('sys.argv[1]'))
mp = json.load(open('sys.argv[2]'))
YD = 0.9144

def centroid(poly):
    P = np.array(poly, float); x, y = P[:, 0], P[:, 1]
    xs, ys = np.roll(x, -1), np.roll(y, -1); cr = x * ys - xs * y; A = cr.sum() / 2
    if abs(A) < 1e-9: return P.mean(0)
    return np.array([((x + xs) * cr).sum() / (6 * A), ((y + ys) * cr).sum() / (6 * A)])

def inside(pt, poly):
    x, y = pt; c = False; n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1): c = not c
    return c

greens = pkg['area']['surfaces']['green']; tees = pkg['area']['surfaces']['tee']
G = np.array([centroid(g) for g in greens]) * YD  # metres, x east / y north (area frame)
T = np.array([centroid(t) for t in tees]) * YD
rounds = list(mp['pinsByRound'].values())
holes = sorted(int(h) for h in rounds[0])
pins_all = [(int(h), np.array(r[h][:2]) / 100) for r in rounds for h in r]
M = np.array([np.mean([np.array(r[str(h)][:2]) for r in rounds], 0) / 100 for h in holes])  # muni metres

def similarity(src, dst, allow_scale=False):
    ms, md = src.mean(0), dst.mean(0); S, D = src - ms, dst - md
    U, s, Vt = np.linalg.svd(S.T @ D); R = (U @ Vt).T
    if np.linalg.det(R) < 0: return None
    k = (s.sum() / (S ** 2).sum()) if allow_scale else 1.0
    t = md - k * R @ ms
    return R, k, t

best = None
for flip in (1, -1):
    Mf = M * np.array([1, flip])
    for deg in np.arange(0, 360, 1.0):
        th = math.radians(deg); R = np.array([[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]])
        Q = Mf @ R.T; t = G.mean(0) - Q.mean(0); Q = Q + t
        d = np.array([np.min(np.linalg.norm(G - q, axis=1)) for q in Q]).mean()
        if best is None or d < best[0]: best = (d, flip, deg)
print('coarse best', best)
d, flip, deg = best
Mf = M * np.array([1, flip])
th = math.radians(deg); R0 = np.array([[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]])
Q = Mf @ R0.T; Q += G.mean(0) - Q.mean(0)
pair = [int(np.argmin(np.linalg.norm(G - q, axis=1))) for q in Q]
print('hole -> green index', dict(zip(holes, pair)), 'unique', len(set(pair)))
for scale in (False, True):
    R, k, t = similarity(Mf, G[pair], allow_scale=scale)
    res = np.linalg.norm((k * Mf @ R.T + t) - G[pair], axis=1)
    print('scale' if scale else 'rigid', 'k=%.5f' % k, 'rot=%.3f deg' % math.degrees(math.atan2(R[1, 0], R[0, 0])), 't=', t.round(2), 'resid m', res.round(1), 'mean %.1f' % res.mean())
R, k, t = similarity(Mf, G[pair])
fx = lambda P: (np.asarray(P) * np.array([1, flip])) @ R.T + t
# every pin played should sit inside its green polygon
ok = []
for h, p in pins_all:
    q = fx(p) / YD; ok.append(inside(q, greens[pair[holes.index(h)]]))
print('pins inside their green:', sum(ok), 'of', len(ok))
# tees: Muni blue tee starts vs nearest OSM tee centroid
for h, xyz in sorted(mp['tees'].items(), key=lambda kv: int(kv[0])):
    q = fx(np.array(xyz[:2]) / 100); dd = np.linalg.norm(T - q, axis=1)
    print('tee hole', h, 'nearest OSM tee %.1f m' % dd.min(), 'inside a tee pad:', any(inside(q / YD, tp) for tp in tees))
# where is Muni's origin in the area frame, and in lat/lon?
o = fx(np.zeros(2)); anchor = pkg['area']['coordinateFrame']['anchorLatLon']
lat0, lon0 = anchor; mlat = 111132.92 - 559.82 * math.cos(2 * math.radians(lat0)); mlon = 111412.84 * math.cos(math.radians(lat0))
olat, olon = lat0 + o[1] / mlat, lon0 + o[0] / mlon
print('Muni origin -> area frame m', o.round(1), 'lat/lon %.7f %.7f' % (olat, olon))
c = mp['course']; print('Muni course lat/lon %.7f %.7f -> offset from origin m: east %.1f north %.1f' % (c['lat'], c['lon'], (c['lon'] - olon) * mlon, (c['lat'] - olat) * mlat))
json.dump({'flip': flip, 'R': R.tolist(), 't_m': t.tolist(), 'originLatLon': [olat, olon], 'pairs': dict(zip(holes, pair))}, open('sys.argv[3]', 'w'), indent=1)
