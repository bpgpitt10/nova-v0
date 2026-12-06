"""Scotland LiDAR: grid squares, tile names, newest survey first, gating, fill values dropped."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "course_model"))
import scotland_lidar  # noqa: E402

ST_ANDREWS = (-2.82, 56.338, -2.79, 56.352)


def test_square_letters_round_trip():
    for sq, origin in [("NO", (300000, 700000)), ("NT", (300000, 600000)), ("NS", (200000, 600000)),
                       ("HY", (300000, 1000000)), ("NC", (200000, 900000)), ("NZ", (400000, 500000))]:
        assert scotland_lidar.square_origin(sq) == origin
        assert scotland_lidar.square_letters(origin[0] + 10, origin[1] + 10) == sq


def test_tile_bounds_from_names():
    assert scotland_lidar.tile_bounds("NO5017_50cm_DTM_ScotlandNationalLiDAR.tif") == (350000, 717000, 351000, 718000)
    assert scotland_lidar.tile_bounds("NO51NW_50CM_DTM_PHASE4.tif") == (350000, 715000, 355000, 720000)
    assert scotland_lidar.tile_bounds("NO51SE_50CM_DTM_PHASE5.tif") == (355000, 710000, 360000, 715000)
    assert scotland_lidar.tile_bounds("NO51_1M_DTM_PHASE1.tif") == (350000, 710000, 360000, 720000)
    assert scotland_lidar.tile_bounds("index.json") is None


def test_find_tiles_newest_first_with_paired_surface():
    box = (350200, 716800, 350800, 717400)
    listing = {
        "lidar/national-lidar-programme/dtm/27700/gridded/NO": [
            "lidar/national-lidar-programme/dtm/27700/gridded/NO5017_50cm_DTM_ScotlandNationalLiDAR.tif",
            "lidar/national-lidar-programme/dtm/27700/gridded/NO6017_50cm_DTM_ScotlandNationalLiDAR.tif"],
        "lidar/national-lidar-programme/dsm/27700/gridded/NO": [
            "lidar/national-lidar-programme/dsm/27700/gridded/NO5017_50cm_DSM_ScotlandNationalLiDAR.tif"],
        "lidar/phase-1/dtm/27700/gridded/NO": ["lidar/phase-1/dtm/27700/gridded/NO51_1M_DTM_PHASE1.tif"],
        "lidar/phase-1/dsm/27700/gridded/NO": [],
    }
    items = scotland_lidar.find_tiles(box, list_keys=lambda prefix: listing.get(prefix, []))
    assert [i["id"] for i in items] == ["NO5017_50cm_DTM_ScotlandNationalLiDAR", "NO51_1M_DTM_PHASE1"]
    assert items[0]["dsm"].endswith("/dsm/27700/gridded/NO5017_50cm_DSM_ScotlandNationalLiDAR.tif")
    assert items[1]["dsm"] is None
    assert items[0]["programme"].startswith("Scotland National")


def test_gate():
    assert scotland_lidar.in_scotland(*ST_ANDREWS)
    assert not scotland_lidar.in_scotland(-3.045, 53.61, -3.02, 53.633)   # Birkdale
    assert scotland_lidar.search((6.57, 46.38, 6.59, 46.40)) is None       # no request made


def _tile(tmp_path, name, bounds, value, fill_cols=0):
    np = pytest.importorskip("numpy")
    rasterio = pytest.importorskip("rasterio")
    from affine import Affine

    x0, y0, x1, y1 = bounds
    z = np.full((int(y1 - y0), int(x1 - x0)), value, dtype="float32")
    if fill_cols:
        z[:, -fill_cols:] = -9999.0  # an undeclared fill value
    path = tmp_path / name
    with rasterio.open(path, "w", driver="GTiff", width=z.shape[1], height=z.shape[0], count=1, dtype="float32",
                       crs="EPSG:27700", transform=Affine(1, 0, x0, 0, -1, y1)) as dst:
        dst.write(z, 1)
    return str(path)


def test_newest_wins_older_fills_and_fill_values_never_blend(tmp_path):
    np = pytest.importorskip("numpy")
    import fetch_sources

    newer = _tile(tmp_path, "new.tif", (350000, 717000, 350100, 717100), 10.0, fill_cols=30)
    older = _tile(tmp_path, "old.tif", (350000, 717000, 350100, 717100), 12.0)
    source = {"demProvider": "srsp-1m", "scotland": {"collection": "x", "items": [
        {"id": "n", "dtm": newer, "dsm": None}, {"id": "o", "dtm": older, "dsm": None}]}}
    arr, _, hrefs = fetch_sources._hrdem_grid(source, "dtm", "EPSG:27700", 350000.0, 717100.0, 100, 100)
    assert hrefs == [newer, older]
    assert np.isfinite(arr).all()
    assert np.nanmin(arr) >= 10.0 - 1e-6 and np.nanmax(arr) <= 12.0 + 1e-6   # no -9999 blended in
    assert arr[50, 10] == pytest.approx(10.0)       # the newer survey where it has heights
    assert arr[50, 95] == pytest.approx(12.0)       # the older one where the newer is empty
