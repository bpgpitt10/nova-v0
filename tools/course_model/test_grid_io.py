"""Heights far above sea level survive the grid file (Wynn, Dec 2026). Run: python3 tools/course_model/test_grid_io.py"""
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from grid_io import load_grid, save_grid  # noqa: E402

with tempfile.TemporaryDirectory() as tmp:
    stem = Path(tmp) / 'dem-utm-1m'
    # Wynn's ground: 620 to 640 m. Before the offset this came back flat at 327.67 m.
    dem = np.linspace(620.0, 640.0, 40 * 30).reshape(40, 30)
    dem[3, 4] = np.nan
    header = save_grid(stem, dem, crs='EPSG:32611', origin_x=0, origin_y=0, pixel_size=1, scale=0.01)
    _, back = load_grid(stem.with_suffix('.json'))
    assert header['offset'] == 620.0, header['offset']
    assert np.isnan(back[3, 4])
    assert np.nanmax(np.abs(back - dem)) <= 0.0051, np.nanmax(np.abs(back - dem))
    # A canopy height grid (0 to 40 m) keeps no offset.
    chm = np.linspace(0.0, 40.0, 100).reshape(10, 10)
    assert save_grid(Path(tmp) / 'chm', chm, crs='EPSG:32611', origin_x=0, origin_y=0, pixel_size=1, scale=0.1)['offset'] == 0.0
    # More range than int16 holds at the scale is an error, never a silent cap.
    try:
        save_grid(Path(tmp) / 'big', np.array([[0.0, 400.0]]), crs='EPSG:32611', origin_x=0, origin_y=0, pixel_size=1, scale=0.01)
    except ValueError:
        pass
    else:
        raise AssertionError('a 400 m span at 1 cm should fail')
    # An older grid (no offset in its header) still reads as before.
    old = Path(tmp) / 'old.json'
    text = stem.with_suffix('.json').read_text().replace('"offset": 620.0,', '')
    old.write_text(text)
    _, legacy = load_grid(old)
    assert abs(np.nanmin(legacy) - (np.nanmin(dem) - 620.0)) < 0.01
print('PASS: heights at any altitude round-trip; spans too big for int16 fail loudly; old grids read as before.')
