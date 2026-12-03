"""Package terrain sampling: unchanged on whole ground, no spikes next to gaps (sea)."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("scipy")
from scipy.ndimage import map_coordinates  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "course_model"))
from build_enriched_package import sample_dem  # noqa: E402


def old_sample(dem, rows, cols):
    z = map_coordinates(np.nan_to_num(dem, nan=-1e4), [rows, cols], order=1, mode="constant", cval=-1e4)
    return np.where(z < -1e3, np.nan, z)


def positions(shape, n=4000, seed=7):
    rng = np.random.default_rng(seed)
    return rng.uniform(0, shape[0] - 1, n), rng.uniform(0, shape[1] - 1, n)


def test_whole_ground_is_exactly_as_before():
    rng = np.random.default_rng(1)
    dem = 100 + np.cumsum(rng.normal(0, 0.3, (60, 80)), axis=1)
    rows, cols = positions(dem.shape)
    assert np.array_equal(sample_dem(dem, rows, cols), old_sample(dem, rows, cols))


def test_no_spikes_next_to_sea():
    dem = np.full((40, 40), 5.0)
    dem[:, 25:] = np.nan  # the sea
    rows, cols = positions(dem.shape)
    new = sample_dem(dem, rows, cols)
    old = old_sample(dem, rows, cols)
    assert np.nanmin(old) < -500  # the bug this replaces
    assert np.nanmin(new) == pytest.approx(5.0) and np.nanmax(new) == pytest.approx(5.0)
    # Points over the sea itself stay empty.
    assert np.isnan(new[cols > 25.5]).all()


def test_off_the_grid_stays_empty():
    dem = np.full((10, 10), 3.0)
    z = sample_dem(dem, np.array([-2.0, 4.0, 20.0]), np.array([4.0, 4.0, 4.0]))
    assert np.isnan(z[0]) and z[1] == 3.0 and np.isnan(z[2])
