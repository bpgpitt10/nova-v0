"""Players' installed GSPro courses -> the crosswalk, and links to loaded maps (crosswalk_from_libraries.py).
No network: places and map courses are made up. Run: python3 tools/course_model/test_crosswalk_from_libraries.py"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import crosswalk_from_libraries as cfl  # noqa: E402

CROSSWALK = [
    {'sgt_id': 10, 'name': 'FarmLinks Golf Course at Pursell Farms', 'location': 'Sylacauga, Alabama, USA',
     'gspro_folder': 'farmlinks_al_2_7_gsp', 'gspro_keys': ['farmlinks_al_2_7_gsp'], 'status': 'matched',
     'osm_type': 'way', 'osm_id': 111},
    {'sgt_id': 11, 'name': 'Wynn Golf Club', 'location': 'Las Vegas, Nevada, USA',
     'gspro_folder': 'wynn_gsp', 'gspro_keys': ['wynn_gsp'], 'status': 'matched', 'osm_type': 'way', 'osm_id': 222},
    {'sgt_id': 12, 'name': 'Quail Lake Golf Club', 'location': 'Waverly, Iowa, USA',
     'gspro_folder': 'quail_lake_ia_gsp', 'gspro_keys': [], 'status': 'matched', 'osm_type': 'way', 'osm_id': 333},
    {'sgt_id': 13, 'name': 'Pinehurst No. 2', 'location': 'Pinehurst, NC', 'gspro_folder': 'pinehurst2_0_2_gsp',
     'gspro_keys': ['pinehurst2_0_2_gsp'], 'status': 'matched', 'osm_type': 'relation', 'osm_id': 444},
]

LIBRARY = [
    {'course_key': 'WYNN_GSP', 'course_name': 'Wynn Golf Club', 'location': 'Las Vegas, NV', 'seen_at': '2026-12-01'},
    {'course_key': 'wynn_gsp - Copy', 'course_name': 'Wynn Golf Club', 'location': 'Las Vegas, NV', 'seen_at': '2026-12-01'},
    {'course_key': 'quail_lake_v2_gsp', 'course_name': 'Quail Lake Golf Club', 'location': 'Waverly, IA', 'seen_at': '2026-12-02'},
    {'course_key': 'quail_lake_ca_gsp', 'course_name': 'Quail Lake Golf Club', 'location': 'Clovis, California', 'seen_at': '2026-12-02'},
    {'course_key': 'kfg_ph8', 'course_name': 'Pinehurst 8', 'location': 'Pinehurst, North Carolina, USA', 'seen_at': '2026-12-03'},
    {'course_key': 'BondHeadNorth', 'course_name': 'The Club at Bond Head - North', 'location': 'Bond Head, Ontario, Canada',
     'seen_at': '2026-12-06'},
    {'course_key': 'farmlinks_hd', 'course_name': 'Farmlinks Golf Club HD', 'location': 'Sylacauga, Alabama, USA',
     'seen_at': '2026-12-04'},
    {'course_key': 'Christmas_Course_GSP', 'course_name': 'The Christmas Wonderland', 'location': '', 'seen_at': '2026-12-04'},
    {'course_key': 'Old_Name', 'course_name': 'Old Name', 'location': 'Bond Head, Ontario, Canada', 'seen_at': '2026-11-01'},
    {'course_key': 'old_name', 'course_name': 'New Name GC', 'location': 'Bond Head, Ontario, Canada', 'seen_at': '2026-12-05'},
]


def test_plan_rows() -> None:
    attach, new = cfl.plan_library_rows(LIBRARY, CROSSWALK)
    # Same name and place as a crosswalk course: the key joins that row.
    # (a copied folder of a known course too).
    assert attach == {11: ['wynn_gsp - Copy'], 12: ['quail_lake_v2_gsp']}, attach
    names = {g['name']: g for g in new}
    # Known keys (any case) are done; a same-named course elsewhere is a course of its own.
    assert 'Wynn Golf Club' not in names
    assert names['Quail Lake Golf Club']['keys'] == ['quail_lake_ca_gsp']
    # Near names never join a row (Pinehurst 8 is not Pinehurst No. 2).
    assert names['Pinehurst 8']['keys'] == ['kfg_ph8']
    # A re-release not in the crosswalk gets its own row, looked up below.
    assert names['Farmlinks Golf Club HD']['keys'] == ['farmlinks_hd']
    # The newest name for a key wins.
    assert 'New Name GC' in names and 'Old Name' not in names
    ids = [g['id'] for g in new]
    assert all(i < 0 for i in ids) and len(set(ids)) == len(ids)
    assert cfl.library_row_id('BondHeadNorth') == cfl.library_row_id('bondheadnorth')


def test_search_name() -> None:
    assert cfl.search_name('Farmlinks Golf Club HD') == 'Farmlinks Golf Club'
    assert cfl.search_name('Chambers Bay (v1)') == 'Chambers Bay'
    assert cfl.search_name('HD') == 'HD'


BOND_HEAD = [
    {'type': 'way', 'id': 223300066, 'name': 'The Club at Bond Head - North', 'lat': 44.088, 'lon': -79.699},
    {'type': 'way', 'id': 223300067, 'name': 'The Club at Bond Head - South', 'lat': 44.082, 'lon': -79.700},
]


def lookups(place, around, named=()):
    return dict(geocode=lambda loc: place, courses_around=lambda batch: list(around), courses_named=lambda c: list(named))


def test_match_new_course() -> None:
    group = {'id': -5, 'name': 'The Club at Bond Head - North', 'location': 'Bond Head, Ontario, Canada',
             'keys': ['BondHeadNorth']}
    row = cfl.match_library_course(group, **lookups({'lat': 44.09, 'lon': -79.69, 'type': 'city'}, BOND_HEAD))
    assert row['status'] == 'matched' and row['osm_id'] == 223300066, row
    assert row['gspro_keys'] == ['BondHeadNorth'] and row['sgt_id'] == -5 and row['notes'] == cfl.NOTE

    # A weak name near the place is only "review".
    weak = cfl.match_library_course({**group, 'name': 'Bond Head Fantasy Links'},
                                    **lookups({'lat': 44.09, 'lon': -79.69, 'type': 'city'}, BOND_HEAD))
    assert weak['status'] == 'review', weak

    # No golf course around: no-map. Place not found: left for the next run. No place: fictional.
    assert cfl.match_library_course(group, **lookups({'lat': 10.0, 'lon': 10.0, 'type': 'city'}, []))['status'] == 'no-map'
    assert cfl.match_library_course(group, **lookups(None, BOND_HEAD)) is None
    assert cfl.match_library_course({**group, 'location': ''}, **lookups(None, []))['status'] == 'fictional'

    # Only a state: no 8 km search, but a strong unique name nearby still matches.
    state = cfl.match_library_course(group, **lookups({'lat': 44.2, 'lon': -79.6, 'type': 'state'}, [], BOND_HEAD))
    assert state['status'] == 'matched' and state['osm_id'] == 223300066, state


def test_links() -> None:
    crosswalk = CROSSWALK + [
        {'sgt_id': -7, 'name': 'Farmlinks Golf Club HD', 'location': 'Sylacauga, Alabama, USA',
         'gspro_folder': 'farmlinks_hd', 'gspro_keys': ['farmlinks_hd'], 'status': 'matched',
         'osm_type': 'way', 'osm_id': 111},
        {'sgt_id': -8, 'name': 'The Club at Bond Head - North', 'location': 'Bond Head, Ontario, Canada',
         'gspro_folder': 'BondHeadNorth', 'gspro_keys': ['BondHeadNorth'], 'status': 'matched',
         'osm_type': 'way', 'osm_id': 223300066},
        {'sgt_id': -9, 'name': 'Wynn Golf Club', 'location': 'Las Vegas, NV', 'gspro_folder': 'wynn_v2_gsp',
         'gspro_keys': ['wynn_v2_gsp'], 'status': 'review', 'osm_type': 'way', 'osm_id': 222},
    ]
    loaded = [
        {'table': 'loaded_courses', 'slug': 'bond-head-north', 'name': 'The Club at Bond Head - North',
         'gspro_aliases': ['The Club at Bond Head - North'], 'osm_type': 'way', 'osm_id': 223300066},
        {'table': 'loaded_courses', 'slug': 'farmlinks-pursell-farms', 'name': 'FarmLinks Golf Course at Pursell Farms',
         'gspro_aliases': ['FarmLinks Golf Course at Pursell Farms', 'farmlinks_al_2_7_gsp'], 'osm_type': 'way', 'osm_id': 111},
        {'table': 'loaded_courses', 'slug': 'wynn', 'name': 'Wynn Golf Club', 'gspro_aliases': ['Wynn Golf Club'],
         'osm_type': 'way', 'osm_id': 222},
        {'table': 'loaded_course_areas', 'slug': 'pinehurst-no-2-area', 'name': 'Pinehurst 2',
         'gspro_aliases': ['Pinehurst 2'], 'osm_type': None, 'osm_id': None},
    ]
    links = cfl.plan_links(crosswalk, loaded)
    assert links[('loaded_courses', 'bond-head-north')] == ['BondHeadNorth'], links
    # Two GSPro courses on FarmLinks' outline: only an exact name links; the HD release isn't named
    # FarmLinks Golf Course at Pursell Farms, so it waits (its own link #289 already covers it).
    assert ('loaded_courses', 'farmlinks-pursell-farms') not in links, links
    # Matched rows only; a review row on the outline links nothing.
    assert links[('loaded_courses', 'wynn')] == ['wynn_gsp'], links
    # A key another loaded course has stays there.
    assert ('loaded_courses', 'wynn') not in cfl.plan_links(
        crosswalk, loaded, [{'gspro_course_key': 'WYNN_GSP', 'course_slug': 'wynn-old'}]), 'a hand-made link wins'
    loaded[2]['gspro_aliases'].append('wynn_gsp')
    assert ('loaded_courses', 'wynn') not in cfl.plan_links(crosswalk, loaded)


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn()
    print('crosswalk from libraries: ok')
