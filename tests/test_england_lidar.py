"""England 1 m LiDAR (Environment Agency): gating, blocks, coverage check, and the dem stage read."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "course_model"))
import england_lidar  # noqa: E402

BIRKDALE = (-3.045, 53.610, -3.020, 53.633)  # lon/lat box around Royal Birkdale


def test_gate_is_great_britain_only():
    assert england_lidar.in_great_britain(*BIRKDALE)
    assert not england_lidar.in_great_britain(6.57, 46.38, 6.59, 46.40)        # Evian
    assert not england_lidar.in_great_britain(176.9, -39.7, 177.1, -39.6)      # Cape Kidnappers
    assert england_lidar.search((6.57, 46.38, 6.59, 46.40)) is None             # no request made


def test_blocks_tile_the_box_exactly():
    box = (330000, 415000, 334500, 418100)
    parts = england_lidar.blocks(box, 2000)
    assert len(parts) == 3 * 2
    assert sum((x1 - x0) * (y1 - y0) for x0, y0, x1, y1 in parts) == 4500 * 3100
    assert max(x1 for _, _, x1, _ in parts) == 334500 and max(y1 for *_, y1 in parts) == 418100


def test_coverage_url_asks_for_a_geotiff_subset():
    url = england_lidar.coverage_url(england_lidar.DTM, 330000, 415000, 332000, 417000)
    assert url.startswith("https://environment.data.gov.uk/spatialdata/lidar-composite-digital-terrain-model-dtm-1m/wcs?")
    assert "request=GetCoverage" in url and "format=image%2Ftiff" in url
    assert "subset=E(330000,332000)" in url and "subset=N(415000,417000)" in url


def _plane(tmp_path, box, sea_east_of=None):
    """A 1 m BNG GeoTIFF over the box: z = 10 + 0.01 * column, nodata east of a line (the sea)."""
    np = pytest.importorskip("numpy")
    rasterio = pytest.importorskip("rasterio")
    from affine import Affine

    x0, y0, x1, y1 = box
    width, height = int(x1 - x0), int(y1 - y0)
    z = 10 + 0.01 * np.tile(np.arange(width, dtype="float32"), (height, 1))
    if sea_east_of is not None:
        z[:, int(sea_east_of - x0):] = -3.4028234663852886e38
    path = tmp_path / "ea.tif"
    with rasterio.open(path, "w", driver="GTiff", width=width, height=height, count=1, dtype="float32",
                       crs="EPSG:27700", transform=Affine(1, 0, x0, 0, -1, y1),
                       nodata=-3.4028234663852886e38) as dst:
        dst.write(z, 1)
    return str(path)


def test_search_takes_england_when_the_course_features_are_covered(tmp_path, monkeypatch):
    pytest.importorskip("pyproj")
    box = england_lidar.bng_box(BIRKDALE)
    path = _plane(tmp_path, box)
    monkeypatch.setattr(england_lidar, "local_copy", lambda url, tries=3: path)
    features = [(-3.04, 53.615), (-3.03, 53.62), (-3.025, 53.63)]
    found = england_lidar.search(BIRKDALE, features)
    assert found and found["provider"] == "ea-1m" and found["featureCover"] == 1.0
    assert all(i["dtm"] != i["dsm"] for i in found["items"])
    covered = sum((x1 - x0) * (y1 - y0) for x0, y0, x1, y1 in (i["bbox"] for i in found["items"]))
    assert covered == (box[2] - box[0]) * (box[3] - box[1])


def test_search_declines_when_course_features_fall_on_nodata(tmp_path, monkeypatch):
    pytest.importorskip("pyproj")
    box = england_lidar.bng_box(BIRKDALE)
    path = _plane(tmp_path, box, sea_east_of=(box[0] + box[2]) / 2)
    monkeypatch.setattr(england_lidar, "local_copy", lambda url, tries=3: path)
    # Half the features east of the line: 50% covered, so it stays on the old fallback.
    features = [(-3.044, 53.62), (-3.043, 53.625), (-3.021, 53.62), (-3.022, 53.625)]
    assert england_lidar.search(BIRKDALE, features) is None


def test_dem_stage_reads_local_copies_onto_the_course_grid(tmp_path, monkeypatch):
    np = pytest.importorskip("numpy")
    pytest.importorskip("pyproj")
    import fetch_sources

    box = england_lidar.bng_box(BIRKDALE)
    path = _plane(tmp_path, box)
    seen = []
    monkeypatch.setattr(england_lidar, "local_copy", lambda url, tries=3: seen.append(url) or path)
    found = {"collection": england_lidar.COLLECTION, "items": [
        {"id": "a", "dtm": "https://example.test/dtm", "dsm": "https://example.test/dsm"}]}
    source = {"demProvider": "ea-1m", "england": found}
    # A 50 x 40 m patch on UTM 30N inside the box.
    arr, _, hrefs = fetch_sources._hrdem_grid(source, "dtm", "EPSG:32630", 498000.0, 5941250.0, 50, 40)
    assert hrefs == ["https://example.test/dtm"] and seen == hrefs
    assert np.isfinite(arr).all() and 10 <= np.nanmin(arr) and np.nanmax(arr) < 10 + 0.01 * (box[2] - box[0])


def test_downloaded_blocks_drop_sea_fill_values(tmp_path, monkeypatch):
    """Open sea came back as big negative numbers, not nodata: they must not reach the grid."""
    np = pytest.importorskip("numpy")
    rasterio = pytest.importorskip("rasterio")
    from affine import Affine

    z = np.full((20, 20), 5.0, dtype="float32")
    z[:, 15:] = -9999.0
    z[0, 0] = -3.4028234663852886e38
    raw = tmp_path / "raw.tif"
    with rasterio.open(raw, "w", driver="GTiff", width=20, height=20, count=1, dtype="float32", crs="EPSG:27700",
                       transform=Affine(1, 0, 330000, 0, -1, 415020), nodata=-3.4028234663852886e38) as dst:
        dst.write(z, 1)
    out = tmp_path / "clean.tif"
    england_lidar._clean(raw, out)
    with rasterio.open(out) as src:
        clean = src.read(1)
    assert np.isnan(clean[:, 15:]).all() and np.isnan(clean[0, 0])
    assert np.nanmin(clean) == 5.0 and np.isfinite(clean[1:, :15]).all()
