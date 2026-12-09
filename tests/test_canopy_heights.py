"""Woodland outlines keep their canopy height (Brian, 5 Dec: Cape Kidnappers' scrub
was flown into as if it were 80 ft pines)."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "course_model"))
from build_enriched_package import canopy_height_yds  # noqa: E402
from build_trees import canopy_heights_by_label  # noqa: E402


def test_p90_per_woodland_region():
    chm = np.zeros((6, 10))
    chm[1:5, 1:4] = 4.0          # scrub, 4 m
    chm[1, 1] = 9.0              # one taller bush: under the 90th percentile of 12 cells
    chm[1:5, 6:9] = 25.0         # pines, 25 m
    labels = np.zeros_like(chm, dtype=int)
    labels[1:5, 1:4] = 1
    labels[1:5, 6:9] = 2
    heights = canopy_heights_by_label(chm, labels, 2)
    assert heights[1] == pytest.approx(4.0, abs=0.6)
    assert heights[2] == 25.0


def test_no_regions():
    assert canopy_heights_by_label(np.zeros((3, 3)), np.zeros((3, 3), dtype=int), 0) == {}


def test_height_in_yards():
    assert canopy_height_yds({'height_m': 4.0}) == 4.4
    assert canopy_height_yds({'height_m': 25}) == 27.3
    assert canopy_height_yds({}) is None
    assert canopy_height_yds(None) is None
    assert canopy_height_yds({'height_m': 'x'}) is None
    assert canopy_height_yds({'height_m': 0}) is None
