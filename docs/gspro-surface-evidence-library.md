# GSPro surface evidence library — working inventory (2026-10-13)

> **Looking for what a surface code means?** Jump to [GSPro surface codes: the living table](#gspro-surface-codes-the-living-table): every code seen so far, the unconfirmed ones, and the courses and holes where they turned up. The rest of this page is the original October write-up.

**Scope.** This is NOT a complete, confirmed list of GSPro's lie surfaces and not a universal numeric codebook. It is a distinction between (1) surface identification, (2) independently measured shot-launch modifiers, and (3) OSM terrain/hazard polygons. These sources MUST NOT be silently interchanged. The user recalls ~11 GSPro surface types; no source currently verifies that total. Observing numeric code **18** for a tee proves raw codes cannot safely be assumed contiguous 0..10.

## Current physics coverage (`src/liveCaddie/surfaceResponse.ts`)

| Current physical-shot category | Launch speed / spin / VLA | Source status | Consequence |
| --- | --- | --- | --- |
| Tee / fairway baseline | 100% / 100% / 100% | Baseline | Normal stock flight |
| Rough | 96% / 61% / 100% | Previously observed GSPro modifiers | Modeled rough response |
| Deep Rough | 82% / 49% / 98% | Previously observed GSPro modifiers; exact HUD text not yet native OCR'd | Distinct deep-rough response |
| Sand / bunker | 77% / 76.5% / 100% | Midpoint of previously observed sand ranges | Model only when independently recognized |
| Green | Not a full-shot modifier | Live Caddie pauses on green | No club recommendation |
| Unrecognized surfaces | No assumed modifier | Unverified | Unknown / explicitly provisional; do not invent a sand penalty |

These are **4 modeled launch-response groups**, not 4 total GSPro lie types. Semi-rough currently shares the rough physics pending independent measurements. Other potential labels (fringe, path, hardpan, pine straw, etc.) are not verified here as actual GSPro enum entries and do not get invented coefficients.

### External GSPro documentation: HUD authority and dynamic penalties

GSPro's own [in-game UI guide](https://gspro.gitbook.io/gspro-knowledge-base/in-game-information/in-game-user-interface) states that the **center text at the top of the minimap is the current lie**; the bottom of the minimap separately displays the up/down and left/right slope angles. This confirms that the existing Companion slope-footer OCR is reading the wrong region for the surface *name*. A bounded OCR pass over the **top bar of the SAME captured minimap frame** is our preferred path to automatically detect Deep Rough, with source freshness/shot identity checked before overriding the rough fallback.

GSPro's [published V2 user guide](https://www.golfinsim.com/wp-content/uploads/2023/11/GSPro-Users-Guide-V2.0.2.pdf) also explains that deep-rough penalties vary dynamically with launch angle and ball speed. Thus 82% speed / 49% spin / 98% VLA is an **observed representative model**, NOT universally correct across a 3W versus 9i (or even across two different launch-angle shots). Accurate next-stage physics requires collecting and fitting actual surface-specific penalty measurements across loft/VLA, not freezing these four coefficients as an exhaustive GSPro emulation.

A third-party simulator venue explicitly enumerates at least eight displayed lie labels—Tee, Fairway, Semi-Rough, Rough, Deep Rough, Pine Straw, Sand, Green—but this is not an official exhaustive GSPro enum specification and does NOT verify the total count of 11. [Venue description](https://loftgolfstudios.com/gameplay).


## GSPro surface codes: the living table

**Start here.** This is the one list of every raw surface code GSPro has written to `currentRound.dat` for Looper players, what each one means if we know, and where each unknown one was found. Not every course uses every code: a code that never shows up on one course may be common on another. The code Live Caddie runs on is `src/adapters/gsproSurfaceCodes.ts`; a code goes in there only once it's confirmed (see "How to confirm a code" below). Update this table whenever a code is confirmed or a new one appears.

Course keys in GSPro: Wildwood Green `WildwoodGreen_GSP`, Muirfield Village `MuirfieldVillage_GSP`, San Miguel `SanMiguel_HD`, Royal New Kent `royal_new_kent_gsp`, Tobacco Road `Tobacco_Road_gsp`, AGC `agc_v1_gsp`, Georgia CC `georgiacc_v2_gsp`, Purbeck `Purbeck_gsp`, DPC Sodgrass `dpc_sodgrass_gsp`, Briarwood West `Briarwood_West_GSP`, Arcadia Bluffs `ArcadiaBluffs_v1_gsp`, Bellerive `Bellerive_gsp`, Shaftesbury `shaftesbury_correct_gsp`.

Counts are from `live_course_shots`, 24 Sep to 28 Nov 2026: 39 course keys, 36 of them real courses (the rest are ranges). "Courses" means real courses, not ranges.

### Confirmed

| Code | Surface | How it was confirmed | Seen (start / end) | Courses |
|---|---|---|---|---|
| 18 | Tee | `StartingSurface` on every tee shot, FarmLinks R255, R269 | 2240 / 23 | 28 |
| 2 | Fairway | Paired with GSPro's lie label, FarmLinks R269 | 818 / 1782 | 32 |
| 1 | Rough | Paired, FarmLinks R269 H3 S4 | 209 / 240 | 25 |
| 3 | Deep Rough | Paired, FarmLinks R269 H3 S1–S2 (was wrongly sand until 30 Oct) | 51 / 86 | 20 |
| 5 | Green | Paired, FarmLinks R269 | 687 / 1682 | 33 |
| 11 | Sand | Paired, FarmLinks R269 H3 S6 | 91 / 143 | 25 |
| 16 | Pine straw (played as rough) | Georgia Golf Club H2 S2, 21 Nov: GSPro said "Pine" | 3 / 27 | 4 (DPC Sodgrass, Georgia CC, Tobacco Road, Royal New Kent) |

### Not confirmed yet

| Code | Best guess | Seen (start / end) | Where it was found | What we know |
|---|---|---|---|---|
| **12** | Semi-rough (confirmed 14 Dec 2026: GSPro's player box said "Semi" for a code 12 ball, Woodbridge H1, 145 yd) | 62 / 185 | 12 of 36 courses: Wildwood Green (holes 1, 3, 4, 5, 11–16, 18), Muirfield Village (1, 2, 4, 5, 10, 11, 13, 14), San Miguel (1, 2, 4, 6, 8, 10, 11), Royal New Kent (1, 2, 3, 7, 11), Tobacco Road (1, 4, 6, 10, 11), AGC (2, 4, 8, 11, 13, 14), Georgia CC (7, 8, 13, 14), Purbeck (3, 4), DPC Sodgrass (2, 10, 16, 18), Briarwood West (1), Arcadia Bluffs (4), Bellerive (5). Also 94 times on the multi-course range. | Brian recalled GSPro saying "Fringe" once (Royal New Kent R279 H2 S3, 21 yd out). But shots that finish on 12 range from 4 to 374 yd from the pin (median 105), and only 35 of 91 are within 30 yd, so it isn't only the fringe; semi-rough beside fairways fits better. Rounds labels it fringe; Live Caddie leaves it unknown. No tagged shots from 12 yet to measure how much speed GSPro takes off. |
| **4** | Cart path (unconfirmed) | 19 / 6 | 4 courses: Tobacco Road (10), San Miguel (1, 6, 10), Briarwood West (8), DPC Sodgrass (6). Also the Sequoyah range. | Finishes 52–374 yd from the pin. Seen as a starting lie more often than a finish, which may mean GSPro places the ball on it after a drop. |
| **15** | Unknown | 0 / 4 | San Miguel (6), multi-course range | One finish 92 yd out. |
| **14** | Tree, branch or bush hit in flight (as `landing.TDmaterial`, the first thing touched; not a lie) | 160 first touches (29 Dec 2026) | 45 courses | Median 25 yd out, often in mid-air, with speed lost on contact. Sanctuary 2: a 7i from deep rough touched 14 after 0.65 yd; the player confirmed a bush and a tree. |
| **0** | Probably "no surface" (out of bounds or off the map) | 0 / 1 | Shaftesbury (8) | Finished 2417 yd from the pin, so the ball was off the course. |
| 6–10, 13, 17 | Never seen | – | – | – |

San Miguel (`SanMiguel_HD`) has 4 of the 5 unconfirmed codes, so it's the best course to test on.

### How to confirm a code

1. Play a hole from the "Where it was found" list until a shot finishes on the code (the Live Caddie shot list and the `live_course_shots.ending_surface_raw` column show it).
2. Before the next shot, screenshot GSPro's minimap: the word at the top of the minimap is GSPro's name for the lie.
3. Record the pair here (course, round, hole, shot, code, GSPro's word). Don't commit the screenshot.
4. Two matching pairs on different holes, with none disagreeing, is enough to move a code to "Confirmed" and add it to `gsproSurfaceCodes.ts`.
5. To set its physics, hit 3 or more tagged shots from it with one club and compare ball speed and spin to the same club off the fairway.

### Refreshing the counts

```sql
-- How often each code appears, and on how many courses (read-only)
with c as (
  select starting_surface_raw code, 'start' side, course_key, gspro_round_id from live_course_shots
  union all select ending_surface_raw, 'end', course_key, gspro_round_id from live_course_shots)
select code, count(*) filter (where side='start') as_start, count(*) filter (where side='end') as_end,
  count(distinct course_key) filter (where gspro_round_id <> -1) courses
from c where code is not null group by code order by code;

-- Where an unconfirmed code was found, by course and hole
select course_key, hole_number, hole_shot, gspro_round_id, round(distance_to_pin_yards) to_pin, observed_at::date
from live_course_shots where ending_surface_raw = 12 and gspro_round_id <> -1 order by course_key, hole_number;
```

### History

**Important nuance about the 2026-10-13 FarmLinks error:** Round 255, first shot traveled 39.9 yd and GSPro's **Shot 2 HUD** unequivocally displayed **Deep Rough**. Live Caddie previously displayed **Sand**, applying a -91.6 yd modeled carry modifier. However, the native JSON exported for that session showed `startingSurfaceRaw:18` and did NOT expose `endingSurfaceRaw`; therefore the particular raw ending code cannot yet be assigned to Deep Rough from that export. The existing decoder's `3 -> sand` association was unsafe, but assigning `3 -> deep rough` would ALSO be premature.

## Paired codes, FarmLinks Round 269 (2026-10-30)

Each row pairs a shot's `EndingSurface` in `currentRound.dat` with GSPro's own minimap lie label for the next shot (golfer screenshot). It is also checked against where the native GSPro position lands on the LiDAR-registered map.

| Raw code | GSPro label | Shots | Map check |
|---|---|---|---|
| 18 | Tee (StartingSurface) | every tee shot | `StartingPOS` on the GKD White tee, 0.0 m |
| 2 | Fairway | H1 S1, H1 S2, H2 S1 | inside mapped fairway |
| 5 | Green | H1 S3, H2 S2, H3 S7 | inside mapped green |
| 1 | Rough | H3 S4 | inside mapped rough, under LiDAR canopy (the ball sat behind a tree) |
| **3** | **Deep Rough** | H3 S1, H3 S2 | outside every mapped surface (OSM has no deep rough) |
| **11** | **Sand** | H3 S6 | inside the mapped greenside bunker |

This settles the Round 255 error: raw 3 is Deep Rough, not sand, and sand is 11. `gsproSurfaceCodes.ts` now maps these six codes as `paired-confirmed`. Unpaired codes (semi-rough, pine straw and others) stay unknown until they have the same evidence.

Also observed: putts are not written as separate records. GSPro repeats the last full shot's record for each putt, so on-green ball positions do not come from the file.

## How to build trustworthy coverage

1. **Observe** a completed GSPro shot with round/course/hole/shot identity and both raw `StartingSurface` and `EndingSurface` from canonical `currentRound.dat`. The Companion now exposes `endingSurfaceRaw` for *future* Windows builds. Do not mistake starting surface for where the ball landed.
2. **Confirm GSPro's actual next-shot HUD label** on the same current hole, either by carefully cropped read-only native OCR or explicit golfer confirmation through the shot-scoped Lie buttons. Present native Lie OCR only reads the 0.9° down / 0.5° right footer and returns `surface:null`; it cannot automatically tell Deep Rough from Sand.
3. **Pair**, with provenance, the HUD label and raw code to the just-completed shot ID, never the stale preceding hole. The new browser evidence store records **local-only** matched pairs when a user clicks a HUD-confirmation button; it does not silently upload data or certify a codebook.
4. **Validate** across several independent shots/holes and GSPro conditions, especially ambiguous code 3 or 11. Record raw speed/spin/VLA penalty log measurements for individual surface types before establishing distinct physics for any new category.
5. **Promote** a mapping to approved interpretation only when there are consistent paired examples with no contradictory samples. A new GSPro version or conflicting pair returns that ID to `unknown`.
6. **Only then automate.** Prefer actual readable HUD surface labels in a bounded native capture for immediate shot state; use numeric code crosswalk where corroborated; use OSM surfaces as uncertain map fallback. Keep physical lie modifiers separate from landing-hazard semantics.

## Hard club policy, independent of surfaces

Driver and Mini Driver are tee-only **by identity** in `clubShotEligibility.ts` and excluded before full-shot candidate/risk evaluation and decision ranking when current shot origin is not explicitly tee. A manual Deep Rough correction changes the surface flight prior but MUST NOT re-enable either driver. Shorter fairway woods/hybrids remain eligible. Offline Aim Lab can infer tee from its mapped tee polygon when there is no live GSPro state; live unknown is NOT tee.

## Field regression

- FarmLinks White H1, Round 255: shot 1 ~39.9 yd total; Shot 2 449.6 yd remaining, GSPro labeled **Deep Rough**, manual correction permitted. Driver and Mini Driver **must** be ineligible and their existing bag-rail buttons should show **TEE ONLY** disabled.
- New read-only Companion diagnostic `endingSurfaceRaw` is the required next data point; no extra shot or one-code global relabel should be requested merely to guess.
- Confirm live wind and slope are sourced from the current HUD and never override verified surface semantics.
