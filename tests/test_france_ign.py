"""France 1 m terrain (IGN): gating, request shape, LiDAR HD first then RGE ALTI, dem stage read."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "course_model"))
import france_ign  # noqa: E402

EVIAN = (6.570, 46.385, 6.592, 46.399)
FEATURES = [(6.575, 46.39), (6.58, 46.392), (6.587, 46.395)]


def test_gate_is_france_only():
    assert france_ign.in_france(*EVIAN)
    assert not france_ign.in_france(-3.045, 53.61, -3.02, 53.633)      # Birkdale
    assert not france_ign.in_france(12.0, 57.46, 12.02, 57.48)        # Vallda
    assert france_ign.search((12.0, 57.46, 12.02, 57.48)) is None      # no request made


def test_map_url_asks_for_one_metre_geotiff():
    url = france_ign.map_url(france_ign.PAIRS[1][1], 960000, 6589000, 962000, 6591000)
    assert url.startswith("https://data.geopf.fr/wms-r/wms?")
    assert "FORMAT=image%2Fgeotiff" in url and "CRS=EPSG%3A2154" in url
    assert "WIDTH=2000" in url and "HEIGHT=2000" in url and "BBOX=960000%2C6589000%2C962000%2C6591000" in url


def _plane(tmp_path, box, name, empty=False):
    np = pytest.importorskip("numpy")
    rasterio = pytest.importorskip("rasterio")
    from affine import Affine

    x0, y0, x1, y1 = box
    width, height = int(x1 - x0), int(y1 - y0)
    z = 480 + 0.01 * np.tile(np.arange(width, dtype="float32"), (height, 1))
    if empty:
        z[:] = -99999.0
    path = tmp_path / f"{name}.tif"
    with rasterio.open(path, "w", driver="GTiff", width=width, height=height, count=1, dtype="float32",
                       crs="EPSG:2154", transform=Affine(1, 0, x0, 0, -1, y1), nodata=-99999.0) as dst:
        dst.write(z, 1)
    return str(path)


def test_lidar_hd_first_where_it_covers(tmp_path, monkeypatch):
    pytest.importorskip("pyproj")
    box = france_ign.lambert_box(EVIAN)
    full = _plane(tmp_path, box, "full")
    monkeypatch.setattr(france_ign, "local_copy", lambda url, tries=3: full)
    found = france_ign.search(EVIAN, FEATURES)
    assert found["collection"] == "IGN LiDAR HD" and found["provider"] == "ign-1m"
    assert "LIDAR-HD_MNT" in found["items"][0]["dtm"] and "LIDAR-HD_MNS" in found["items"][0]["dsm"]


def test_rge_alti_where_lidar_hd_isnt_flown(tmp_path, monkeypatch):
    pytest.importorskip("pyproj")
    box = france_ign.lambert_box(EVIAN)
    full, empty = _plane(tmp_path, box, "full"), _plane(tmp_path, box, "empty", empty=True)
    monkeypatch.setattr(france_ign, "local_copy", lambda url, tries=3: empty if "LIDAR-HD" in url else full)
    found = france_ign.search(EVIAN, FEATURES)
    assert found["collection"] == "IGN RGE ALTI 1 m"
    assert "LIDAR-HD" not in found["items"][0]["dtm"] and "HIGHRES" in found["items"][0]["dtm"]
    assert "HIGHRES.MNS" in found["items"][0]["dsm"]


def test_neither_covers_falls_back(tmp_path, monkeypatch):
    pytest.importorskip("pyproj")
    empty = _plane(tmp_path, france_ign.lambert_box(EVIAN), "empty", empty=True)
    monkeypatch.setattr(france_ign, "local_copy", lambda url, tries=3: empty)
    assert france_ign.search(EVIAN, FEATURES) is None


def test_dem_stage_reads_france_blocks(tmp_path, monkeypatch):
    np = pytest.importorskip("numpy")
    from pyproj import Transformer
    import fetch_sources

    full = _plane(tmp_path, france_ign.lambert_box(EVIAN), "full")
    seen = []
    monkeypatch.setattr(france_ign, "local_copy", lambda url, tries=3: seen.append(url) or full)
    source = {"demProvider": "ign-1m", "france": {"collection": "IGN LiDAR HD", "items": [
        {"id": "a", "dtm": "https://example.test/dtm", "dsm": "https://example.test/dsm"}]}}
    x, y = Transformer.from_crs("EPSG:4326", "EPSG:32632", always_xy=True).transform(6.58, 46.392)
    arr, _, hrefs = fetch_sources._hrdem_grid(source, "dtm", "EPSG:32632", float(int(x)), float(int(y)), 40, 30)
    assert hrefs == seen == ["https://example.test/dtm"]
    assert np.isfinite(arr).all() and 480 <= np.nanmin(arr) < 520
