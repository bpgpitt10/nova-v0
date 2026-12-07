"""A loaded course gets the GSPro keys whose GSPro name is exactly its name (Bond Head North, 6 Dec).
Run: python3 tools/course_model/test_gspro_library_link.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import course_load_worker as worker  # noqa: E402

ROWS = [
    {'course_key': 'BondHeadNorth', 'course_name': 'The Club at Bond Head - North', 'location': 'Bond Head, Ontario, Canada'},
    {'course_key': 'BondHeadSouth', 'course_name': 'The Club at Bond Head - South', 'location': 'Bond Head, Ontario, Canada'},
    {'course_key': 'quail_lake_gsp', 'course_name': 'Quail Lake Golf Club', 'location': 'Clovis, California, USA'},
    {'course_key': 'quail_lake_ia_gsp', 'course_name': 'Quail Lake Golf Club', 'location': 'Waverly, IA'},
    {'course_key': 'kfg_ph8', 'course_name': 'Pinehurst 8', 'location': 'Pinehurst, NC'},
    {'course_key': 'oak_quarry_gsp', 'course_name': 'Oak Quarry Golf Club', 'location': ''},
    {'course_key': 'BondHeadNorth', 'course_name': 'The Club at Bond Head - North', 'location': 'Bond Head, Ontario, Canada'},
]


def test_exact_name_same_place() -> None:
    keys = worker.library_keys_for_name(ROWS, ['The Club at Bond Head - North'], 'New Tecumseth, Ontario')
    assert keys == ['BondHeadNorth'], keys  # once, not the South course


def test_same_name_other_place() -> None:
    keys = worker.library_keys_for_name(ROWS, ['Quail Lake Golf Club'], 'Waverly, Iowa, USA')
    assert keys == ['quail_lake_ia_gsp'], keys


def test_near_names_never_link() -> None:
    assert worker.library_keys_for_name(ROWS, ['Pinehurst No. 8'], 'Pinehurst, NC') == []


def test_any_of_the_course_names_and_unknown_place() -> None:
    keys = worker.library_keys_for_name(ROWS, ['Oak Quarry', 'Oak Quarry Golf Club'], 'Riverside, CA')
    assert keys == ['oak_quarry_gsp'], keys


def test_alias_names_skip_folder_keys() -> None:
    assert worker.alias_names(['Oak Quarry Golf Club', 'oakquarry_gsp', 'Oak Quarry']) == ['Oak Quarry Golf Club', 'Oak Quarry']


def test_names_compare_like_the_site() -> None:
    assert worker.gspro_name("Caledonia Golf & Fish Club") == 'caledonia golf and fish club'
    assert worker.same_place('Harrison, ID', "Coeur d'Alene, Idaho, USA")
    assert not worker.same_place('Clovis, California, USA', 'Waverly, Iowa, USA')
    assert worker.same_place('', 'Waverly, Iowa')


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn()
    print('gspro library link: ok')
