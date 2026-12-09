"""Nine-hole courses load like eighteens (29 Nov 2026; Jefferson District, Falls Church).

Run: python tools/course_model/test_nine_hole.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fetch_osm_course_snapshot as fetcher  # noqa: E402


def route(ref, x):
    return {"type": "way", "id": 1000 + ref, "tags": {"golf": "hole", "ref": str(ref)},
            "geometry": [{"lat": 38.87, "lon": -77.2 + x}, {"lat": 38.871, "lon": -77.2 + x}]}


def payload(refs):
    return {"elements": [route(ref, ref * 0.002) for ref in refs]}


# A complete nine: accepted, holes 1-9.
holes = fetcher.validate_holes(payload(range(1, 10)))
assert sorted(holes) == list(range(1, 10)), holes

# A complete eighteen: unchanged.
assert sorted(fetcher.validate_holes(payload(range(1, 19)))) == list(range(1, 19))

# Holes 1-8 only, or an eighteen with the back nine missing part-way: still rejected (as 18).
for refs, missing in ((list(range(1, 9)), "[9, 10, 11, 12, 13, 14, 15, 16, 17, 18]"), (list(range(1, 13)), "[13, 14, 15, 16, 17, 18]")):
    try:
        fetcher.validate_holes(payload(refs))
    except ValueError as error:
        assert f"holes missing: {missing}" in str(error), error
    else:
        raise AssertionError(f"{refs} should be rejected")

print("nine-hole checks ok")
