"""EXPERIMENTAL voice commands: the parser and the listener's bookkeeping.

No speech engine or microphone here; the packaged build's selftest covers those.
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "helpers"))

import looper_voice as voice  # noqa: E402


class ParseCommandTest(unittest.TestCase):
    def test_arm_a_named_club(self):
        self.assertEqual(voice.parse_command("looper arm three wood"), {"action": "arm", "club": "3W"})
        self.assertEqual(voice.parse_command("caddie arm seven iron"), {"action": "arm", "club": "7i"})
        self.assertEqual(voice.parse_command("caddy sand wedge"), {"action": "arm", "club": "SW"})
        self.assertEqual(voice.parse_command("looper driver"), {"action": "arm", "club": "Driver"})
        self.assertEqual(voice.parse_command("looper arm mini driver"), {"action": "arm", "club": "Mini Driver"})
        self.assertEqual(voice.parse_command("looper four hybrid"), {"action": "arm", "club": "4H"})

    def test_club_nicknames(self):
        self.assertEqual(voice.parse_command("looper pitching"), {"action": "arm", "club": "PW"})
        self.assertEqual(voice.parse_command("looper arm lob"), {"action": "arm", "club": "LW"})
        self.assertEqual(voice.parse_command("caddie four rescue"), {"action": "arm", "club": "4H"})

    def test_arm_what_the_screen_shows(self):
        self.assertEqual(voice.parse_command("looper arm it"), {"action": "arm-shown"})
        self.assertEqual(voice.parse_command("caddie arm"), {"action": "arm-shown"})

    def test_clear(self):
        for word in ("cancel", "never mind", "stop"):
            self.assertEqual(voice.parse_command(f"looper {word}"), {"action": "clear"}, word)

    def test_reset_unlocks_the_club_and_the_sims_own_aim(self):
        # Brian, 23 Dec: "reset aim. disarm club. lots of variations like that".
        for wording in ("reset", "reset aim", "reset my aim", "reset the aim", "aim reset", "reset the shot", "reset it",
                        "reset everything", "disarm", "disarm it", "disarm the club", "disarm my club", "unlock",
                        "unlock the club", "release the club", "clear", "clear it", "clear the club", "clear my aim",
                        "undo aim", "undo that", "start over", "default aim", "go with the game aim", "let go", "please reset"):
            self.assertEqual(voice.parse_command("looper " + wording), {"action": "clear", "aim": "reset"}, wording)
        # Still their own commands.
        self.assertEqual(voice.parse_command("looper reset the wind"), {"action": "wind"})
        self.assertEqual(voice.parse_command("looper your line"), {"action": "aim-reset"})
        self.assertEqual(voice.parse_command("looper clear the screen"), {"action": "gspro", "key": "hideui"})
        self.assertIsNone(voice.parse_command("reset my aim"))  # still needs the wake word
        for word in ("reset", "disarm", "unlock the club"):
            self.assertIn(word.replace(" the", ""), voice.grammar())

    def test_refresh_alone_reads_the_screen_again(self):
        # Brian, 26 Dec: on-course practice, after a ball is dropped somewhere new.
        for wording in ("refresh", "refresh it", "refresh the yards", "refresh my distance", "please refresh", "update", "update yards"):
            self.assertEqual(voice.parse_command("looper " + wording), {"action": "refresh"}, wording)
        for wording in ("refresh wind", "refresh the wind", "update wind"):
            self.assertEqual(voice.parse_command("looper " + wording), {"action": "wind"}, wording)
        self.assertIsNone(voice.parse_command("refresh"))
        self.assertIsNone(voice.parse_command("looper refresh seven iron"))
        self.assertIn("refresh distance", voice.grammar())

    def test_marks_the_last_shot_on_the_range(self):
        # Brian, 26 Dec: "looper, delete", "looper felt perfect" or perfect, "looper, mishit".
        for mark, wordings in {
            "delete": ("delete", "delete it", "delete that", "delete that shot", "delete the last shot", "please delete that", "remove that one"),
            "perfect": ("perfect", "felt perfect", "that felt perfect", "pure", "that was pure"),
            "mishit": ("mishit", "miss hit", "a miss hit", "that was a miss hit", "bad shot", "bad contact"),
            "undo": ("undo delete", "bring it back", "put it back"),
        }.items():
            for wording in wordings:
                self.assertEqual(voice.parse_command("looper " + wording), {"action": "shot", "mark": mark}, wording)
        for wording in ("delete", "perfect"):
            self.assertIsNone(voice.parse_command(wording), "still needs the wake word")
        for wording in ("delete seven iron", "delete aim", "perfect left five", "delete hole"):
            self.assertIsNone(voice.parse_command("looper " + wording), wording)
        # What these words sound near, or used to mean.
        self.assertEqual(voice.parse_command("looper hit again"), {"action": "gspro", "key": "mulligan"})
        self.assertEqual(voice.parse_command("looper undo that"), {"action": "clear", "aim": "reset"})
        self.assertEqual(voice.parse_command("looper lob wedge"), {"action": "arm", "club": "LW"})
        self.assertIn("miss hit", voice.grammar())
        self.assertNotIn("mishit", voice.grammar())

    def test_aim(self):
        self.assertEqual(voice.parse_command("looper aim left five yards"),
                         {"action": "aim", "direction": "left", "yards": 5})
        self.assertEqual(voice.parse_command("looper aim right ten"),
                         {"action": "aim", "direction": "right", "yards": 10})
        self.assertEqual(voice.parse_command("looper aim left twenty five"),
                         {"action": "aim", "direction": "left", "yards": 25})
        self.assertEqual(voice.parse_command("looper aim right one yard"),
                         {"action": "aim", "direction": "right", "yards": 1})
        # No number: one aim step.
        self.assertEqual(voice.parse_command("caddie aim left"),
                         {"action": "aim", "direction": "left", "yards": voice.DEFAULT_AIM_YARDS})
        self.assertEqual(voice.parse_command("looper aim center"), {"action": "aim-reset"})
        self.assertIsNone(voice.parse_command("looper aim"))
        self.assertIsNone(voice.parse_command("looper aim five"))
        self.assertIsNone(voice.parse_command("looper aim left thirty five"))  # past the limit

    def test_other_looper_actions(self):
        self.assertEqual(voice.parse_command("looper club up"), {"action": "club-step", "direction": "up"})
        self.assertEqual(voice.parse_command("caddie club down"), {"action": "club-step", "direction": "down"})
        self.assertEqual(voice.parse_command("looper refresh wind"), {"action": "wind"})
        self.assertEqual(voice.parse_command("looper details"), {"action": "view", "view": "details"})
        self.assertEqual(voice.parse_command("looper diagnostics"), {"action": "diagnostics"})

    def test_lock_is_arm(self):
        # Brian, 9 Dec: "looper lock seven", "lock in the seven iron", "lock the seven iron".
        for wording in ("lock seven iron", "lock the seven iron", "lock in the seven iron", "lock in seven iron",
                        "lock me in the seven iron"):
            self.assertEqual(voice.parse_command(f"looper {wording}"), {"action": "arm", "club": "7i"}, wording)
        for wording in ("lock", "lock it", "lock it in", "lock in", "lock that"):
            self.assertEqual(voice.parse_command(f"looper {wording}"), {"action": "arm-shown"}, wording)
        self.assertEqual(voice.parse_command("looper lock your pick"), {"action": "arm-recommended"})
        self.assertEqual(voice.parse_command("looper lock the flop"), {"action": "chip", "shot": "flop", "arm": True})
        self.assertEqual(voice.parse_command("looper lock in safest"), {"action": "aim-line", "line": "safest", "arm": True})
        self.assertIsNone(voice.parse_command("looper seven iron in"))
        self.assertIsNone(voice.parse_command("looper in"))

    def test_a_number_alone_needs_arm_or_lock(self):
        self.assertEqual(voice.parse_command("looper lock seven"), {"action": "arm", "club": None, "number": 7})
        self.assertEqual(voice.parse_command("looper lock in the nine"), {"action": "arm", "club": None, "number": 9})
        self.assertEqual(voice.parse_command("looper arm three"), {"action": "arm", "club": None, "number": 3})
        self.assertIsNone(voice.parse_command("looper seven"))
        self.assertIsNone(voice.parse_command("looper lock twenty"))

    def test_card_views_and_map_layers(self):
        for wording, view in (("show details", "details"), ("show detailed view", "details"), ("detailed view", "details"),
                              ("full view", "details"), ("simple", "simple"), ("simple view", "simple"),
                              ("hide details", "simple")):
            self.assertEqual(voice.parse_command(f"looper {wording}"), {"action": "view", "view": view}, wording)
        for wording, layer in (("ninety five", "95"), ("show practice shots", "practice"), ("risk tail", "risk")):
            self.assertEqual(voice.parse_command(f"looper {wording}"), {"action": "map", "layer": layer}, wording)

    def test_natural_wordings(self):
        same = {
            "wind": ["wind", "update wind", "fix the wind", "give me new wind", "new wind", "check the wind"],
            "arm-shown": ["arm that", "lock it in", "send it"],
            "arm-recommended": ["your call", "your pick", "the play", "arm your pick"],
            "clear": ["never mind", "stop", "cancel"],
            "aim-reset": ["your line", "center it", "aim center"],
            "confirm": ["yes", "do it", "confirm"],
        }
        for action, wordings in same.items():
            for wording in wordings:
                self.assertEqual(voice.parse_command("looper " + wording), {"action": action}, wording)
        left5 = {"action": "aim", "direction": "left", "yards": 5}
        for wording in ("left five", "five left", "five yards left", "move it left five", "aim five left"):
            self.assertEqual(voice.parse_command("looper " + wording), left5, wording)
        self.assertEqual(voice.parse_command("looper a little right"),
                         {"action": "aim", "direction": "right", "yards": voice.DEFAULT_AIM_YARDS})
        for wording in ("up a club", "more club", "one more club", "give me more club"):
            self.assertEqual(voice.parse_command("caddie " + wording),
                             {"action": "club-step", "direction": "up"}, wording)
        self.assertEqual(voice.parse_command("caddie less club"), {"action": "club-step", "direction": "down"})
        for wording in ("give me the three wood", "switch two three wood", "i want the three wood"):
            self.assertEqual(voice.parse_command("looper " + wording), {"action": "arm", "club": "3W"}, wording)
        self.assertEqual(voice.parse_command("looper two iron"), {"action": "arm", "club": "2i"})
        for wording, key in (("show the overview", "flyover"), ("card", "scorecard"), ("grid", "greengrid"),
                             ("flag", "pin"), ("shot camera", "shotcam"), ("putting mode", "putt")):
            self.assertEqual(voice.parse_command("looper " + wording), {"action": "gspro", "key": key}, wording)

    def test_retry_does_the_same_aim_again(self):
        for wording in ("retry", "try again", "again", "do it again", "aim again", "please retry"):
            self.assertEqual(voice.parse_command("looper " + wording), {"action": "retry"}, wording)
        self.assertEqual(voice.parse_command("looper do it"), {"action": "confirm"})
        self.assertIn("retry", voice.grammar())

    def test_chip_shots_show_or_arm(self):
        # Brian, 21 Nov: "pitch" shows it, "show me the pitch shot" too; "arm" aims it.
        for wording, shot in (("pitch", "pitch"), ("show me the pitch shot", "pitch"), ("show me pitch", "pitch"),
                              ("flop", "flop"), ("the flop shot", "flop"), ("chip", "chip"),
                              ("bump and run", "bump"), ("give me the bump and run", "bump")):
            self.assertEqual(voice.parse_command("looper " + wording),
                             {"action": "chip", "shot": shot, "arm": False}, wording)
        for wording, shot in (("arm the pitch", "pitch"), ("arm flop", "flop"), ("arm the bump and run", "bump")):
            self.assertEqual(voice.parse_command("looper " + wording),
                             {"action": "chip", "shot": shot, "arm": True}, wording)
        # Wedges stay wedges: "pitching" and "lob" are clubs, not chips.
        self.assertEqual(voice.parse_command("looper pitching wedge"), {"action": "arm", "club": "PW"})
        self.assertEqual(voice.parse_command("looper lob"), {"action": "arm", "club": "LW"})
        self.assertEqual(voice.parse_command("looper arm it"), {"action": "arm-shown"})
        self.assertIn("pitch", voice.grammar())
        self.assertIn("bump and run", voice.grammar())

    def test_wedge_flights_show_or_arm(self):
        # Brian, 23 Nov: the Wedge Lab's four flights, said the way the chips are.
        for wording, shot in (("runner", "runner"), ("show me the runner", "runner"),
                              ("flighted", "flighted"), ("the flighted shot", "flighted"), ("flight it", "flighted"),
                              ("standard", "standard"), ("give me the stock shot", "standard"),
                              ("high", "high"), ("show me the high one", "high")):
            self.assertEqual(voice.parse_command("looper " + wording),
                             {"action": "chip", "shot": shot, "arm": False}, wording)
        for wording, shot in (("arm the standard", "standard"), ("arm flighted", "flighted"), ("arm the high shot", "high")):
            self.assertEqual(voice.parse_command("looper " + wording),
                             {"action": "chip", "shot": shot, "arm": True}, wording)
        # Nothing else changed meaning: clubs, club steps and aim lines are as they were.
        self.assertEqual(voice.parse_command("looper sand wedge"), {"action": "arm", "club": "SW"})
        self.assertEqual(voice.parse_command("looper club up"), {"action": "club-step", "direction": "up"})
        self.assertEqual(voice.parse_command("looper safest line"), {"action": "aim-line", "line": "safest", "arm": False})
        for word in ("runner", "flighted", "standard", "high"):
            self.assertIn(word, voice.grammar())

    def test_aim_lines_show_or_arm(self):
        for wording, line in (("second best", "second"), ("the safest line", "safest"), ("best line", "best"),
                              ("show me the safe line", "safest")):
            self.assertEqual(voice.parse_command("looper " + wording),
                             {"action": "aim-line", "line": line, "arm": False}, wording)
        for wording, line in (("arm second best", "second"), ("arm the safest", "safest"), ("arm best", "best"),
                              ("arm the safe one", "safest")):
            self.assertEqual(voice.parse_command("looper " + wording),
                             {"action": "aim-line", "line": line, "arm": True}, wording)
        # Still clubs and plain arming, not lines.
        self.assertEqual(voice.parse_command("looper arm three wood"), {"action": "arm", "club": "3W"})
        self.assertEqual(voice.parse_command("looper arm it"), {"action": "arm-shown"})
        self.assertIsNone(voice.parse_command("looper safest three wood"))

    def test_natural_wordings_do_not_loosen_the_rules(self):
        for wording in ("five wood left", "wind left", "left right", "wind wind", "three wood wind",
                        "club", "give me the", "more", "left five three wood"):
            self.assertIsNone(voice.parse_command("looper " + wording), wording)
        self.assertIsNone(voice.parse_command("update wind"))  # still needs the wake word

    def test_gspro_views_are_their_own_commands_not_clubs(self):
        # "Looper, flyover" used to be heard as five wood.
        self.assertEqual(voice.parse_command("looper flyover"), {"action": "gspro", "key": "flyover"})
        self.assertEqual(voice.parse_command("looper fly over"), {"action": "gspro", "key": "flyover"})
        # Ending a flyover is its own wording (19 Nov), not "clear" or "cancel" on their own.
        for wording in ("end flyover", "cancel flyover", "stop flyover", "kill flyover", "escape flyover"):
            self.assertEqual(voice.parse_command(f"looper {wording}"), {"action": "gspro", "key": "skipflyover"}, wording)
        self.assertEqual(voice.parse_command("looper cancel"), {"action": "clear"})
        self.assertEqual(voice.parse_command("caddie scorecard"), {"action": "gspro", "key": "scorecard"})
        self.assertEqual(voice.parse_command("looper heat map"), {"action": "gspro", "key": "heatmap"})
        for wording, key in (("tee left", "teeleft"), ("tee right", "teeright"), ("rangefinder", "rangefinder"),
                             ("green dots", "dots"), ("aim camera", "aimcam"), ("ball camera", "ballcam"),
                             ("go to ball", "gotoball"), ("next hole", "nexthole"), ("last hole", "prevhole")):
            self.assertEqual(voice.parse_command(f"looper {wording}"), {"action": "gspro", "key": key}, wording)
        # Muni Golf's whole set, said the ways people say it (23 Dec).
        for key, wordings in {
            "flyover": ("play the flyover", "fly the hole", "hole flyover", "show me the hole preview"),
            "scorecard": ("show the scorecard", "hide scorecard", "scores"),
            "heatmap": ("slope map", "show me the slopes", "green slope", "hide the heat map"),
            "mulligan": ("take a mulligan", "do over", "breakfast ball", "hit again"),
            "putt": ("putter", "switch the putter", "putting"),
            "hideui": ("hide everything", "hide the display"),
            "teeleft": ("tee box left", "slide left"), "teeright": ("tee box right", "slide right"),
            "aimcam": ("target view", "aim view"), "ballcam": ("ball view", "behind the ball"),
            "replay": ("instant replay", "show the replay", "stop the replay"), "preview": ("shot preview", "hide the preview"),
            "zoom": ("zoom in", "zoom out"), "freecam": ("free camera", "drone view"), "teemove": ("move the tee",),
            "nextplayer": ("next player", "skip player"), "prevplayer": ("previous player", "last player"),
            "fastforward": ("fast forward", "speed it up", "hurry up"),
            "clubup": ("game club up",), "clubdown": ("game club down",),
        }.items():
            for wording in wordings:
                self.assertEqual(voice.parse_command(f"looper {wording}"), {"action": "gspro", "key": key}, wording)
        # Looper's own club still steps with "club up", and aim moves are still aim moves.
        self.assertEqual(voice.parse_command("looper club up"), {"action": "club-step", "direction": "up"})
        self.assertEqual(voice.parse_command("looper move left five"), {"action": "aim", "direction": "left", "yards": 5})
        # "tee left" is GSPro's tee box, not an aim move.
        self.assertEqual(voice.parse_command("looper left"), {"action": "aim", "direction": "left", "yards": voice.DEFAULT_AIM_YARDS})

    def test_nothing_without_a_wake_word(self):
        self.assertIsNone(voice.parse_command("arm three wood"))
        self.assertIsNone(voice.parse_command("three wood"))
        self.assertIsNone(voice.parse_command("aim left five"))
        self.assertIsNone(voice.parse_command(""))
        self.assertIsNone(voice.parse_command(None))

    def test_wake_word_alone_or_noise_is_not_a_command(self):
        self.assertIsNone(voice.parse_command("looper"))
        self.assertIsNone(voice.parse_command("[unk] looper [unk]"))

    def test_every_word_must_belong_to_the_command(self):
        self.assertIsNone(voice.parse_command("looper three wood left"))
        self.assertIsNone(voice.parse_command("looper arm it up"))
        self.assertIsNone(voice.parse_command("looper clear three wood"))
        self.assertIsNone(voice.parse_command("looper club"))

    def test_noise_around_a_command_is_ignored(self):
        self.assertEqual(voice.parse_command("[unk] caddie arm nine iron"), {"action": "arm", "club": "9i"})
        self.assertEqual(voice.parse_command("looper looper arm it"), {"action": "arm-shown"})

    def test_bag_limits_what_can_be_heard(self):
        full = voice.grammar()
        bag = voice.grammar(frozenset({"Driver", "7i", "SW"}))
        self.assertIn("five wood", full)
        self.assertNotIn("five wood", bag)
        self.assertIn("seven iron", bag)
        self.assertIn("sand", bag)
        self.assertIn("flyover", bag)
        self.assertEqual(bag[-1], "[unk]")
        self.assertEqual(len(bag), len(set(bag)))
        # One spelling per sound, or the recogniser's confidence is split.
        self.assertIn("caddy", full)
        self.assertNotIn("caddie", full)
        self.assertNotIn("fly over", full)

    def test_confidence_is_the_weakest_real_word(self):
        result = {"text": "looper arm three wood", "result": [
            {"word": "looper", "conf": 1.0}, {"word": "arm", "conf": 0.9},
            {"word": "[unk]", "conf": 0.1}, {"word": "three", "conf": 0.42}, {"word": "wood", "conf": 1.0},
        ]}
        self.assertEqual(voice.confidence(result), 0.42)
        self.assertIsNone(voice.confidence({"text": ""}))


class ListenerBookkeepingTest(unittest.TestCase):
    def test_events_are_numbered_and_duplicates_dropped(self):
        listener = voice.VoiceListener()
        first = listener.handle_text("looper arm three wood", 0.9)
        self.assertEqual(first["seq"], 1)
        self.assertEqual(first["club"], "3W")
        self.assertEqual(first["conf"], 0.9)
        # The recogniser can report the same breath twice.
        self.assertIsNone(listener.handle_text("looper arm three wood"))
        second = listener.handle_text("looper clear")
        self.assertEqual(second["seq"], 2)
        self.assertIsNone(second["club"])

    def test_first_poll_never_replays_old_commands(self):
        listener = voice.VoiceListener()
        listener.handle_text("looper arm three wood")
        first_poll = listener._payload("listening", None, None)
        self.assertEqual(first_poll["events"], [])
        self.assertEqual(first_poll["latest"], 1)
        listener.handle_text("looper clear")
        later = listener._payload("listening", None, first_poll["latest"])
        self.assertEqual([event["action"] for event in later["events"]], ["clear"])

    def test_wake_word_alone_opens_a_short_window(self):
        listener = voice.VoiceListener()
        self.assertIsNone(listener.handle_text("looper"))
        heard = listener._payload("listening", None, 0)["lastHeard"]
        self.assertTrue(heard["waiting"])
        self.assertFalse(heard["command"])
        # The command follows without the wake word.
        event = listener.handle_text("aim left five")
        self.assertEqual((event["action"], event["direction"], event["yards"]), ("aim", "left", 5))
        # The window closes once it is used.
        self.assertIsNone(listener.handle_text("three wood"))

    def test_awake_from_the_wake_word_until_the_sentence_ends(self):
        listener = voice.VoiceListener()
        self.assertFalse(listener.awake())
        listener.handle_partial("three wood")
        self.assertFalse(listener.awake(), "no wake word")
        listener.handle_partial("looper lock")
        self.assertTrue(listener.awake(), "mid-sentence")
        listener.handle_text("looper lock seven iron")
        self.assertFalse(listener.awake(), "the command finished it")
        listener.handle_partial("looper")
        listener.handle_text("looper")
        self.assertTrue(listener.awake(), "Looper alone: still waiting for the command")
        listener.handle_text("lock seven iron")
        self.assertFalse(listener.awake())

    def test_wake_word_with_a_bad_command_is_a_miss_not_a_window(self):
        listener = voice.VoiceListener()
        self.assertIsNone(listener.handle_text("looper three wood left"))
        heard = listener._payload("listening", None, 0)["lastHeard"]
        self.assertFalse(heard["waiting"])
        self.assertFalse(heard["command"])
        self.assertIsNone(listener.handle_text("three wood"))

    def test_chatter_is_not_remembered(self):
        listener = voice.VoiceListener()
        listener.handle_text("looper arm it")
        listener.handle_text("[unk] three wood [unk]")
        self.assertEqual(listener._payload("listening", None, 0)["lastHeard"]["text"], "looper arm it")

    def test_level_and_resampling(self):
        import array
        import math

        silence = array.array("h", [0] * 4000).tobytes()
        self.assertEqual(voice._level(silence), 0.0)
        loud = array.array("h", [int(20000 * math.sin(i / 5)) for i in range(4000)]).tobytes()
        self.assertGreater(voice._level(loud), 0.3)
        # 48 kHz -> 16 kHz keeps a third of the samples, across block edges too.
        block = array.array("h", [1000] * 12000).tobytes()
        out_a, state = voice._to_16k(block, 48000, None)
        out_b, state = voice._to_16k(block, 48000, state)
        self.assertAlmostEqual((len(out_a) + len(out_b)) / 2, 8000, delta=4)
        self.assertEqual(voice._to_16k(block, 16000, None)[0], block)

    def test_no_model_means_unavailable_and_no_microphone(self):
        # In this test environment there is no speech model, so a poll must
        # not start a listening thread.
        if voice.available():
            self.skipTest("a speech model is installed here")
        payload = voice.LISTENER.poll(None, clubs=frozenset({"Driver"}))
        self.assertEqual(payload["status"], "unavailable")
        self.assertIsNone(voice.LISTENER._thread)


if __name__ == "__main__":
    unittest.main()
