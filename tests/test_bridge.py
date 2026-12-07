"""Tests for the bridge's mood rules, heartbeat and saved state.

Run with the bridge's own Python (it has pyserial):
    ~/.desk-buddy/venv/bin/python -m unittest discover -s tests -v
Nothing here touches the real board, speakers or ~/.desk-buddy: the bridge is pointed at a temp
folder and given fake device / focus / sound objects.
"""
import importlib.util, json, logging, os, shutil, subprocess, sys, tempfile, threading, time, unittest
from unittest import mock

HOME = tempfile.mkdtemp(prefix="deskbuddy-test-")
os.environ["DESKBUDDY_HOME"] = HOME
_spec = importlib.util.spec_from_file_location(
    "buddy_bridge", os.path.join(os.path.dirname(__file__), "..", "tools", "buddy_bridge.py"))
bridge = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bridge)

# a fixed moment at local noon, so "night" never kicks in by accident
NOON = time.mktime(time.struct_time((2026, 11, 11, 12, 0, 0, 0, 0, -1)))


class FakeDevice:
    connected = True
    def __init__(self): self.sent = []
    def send(self, cmd, quiet=False): self.sent.append(cmd); return True


class FakeFocus:
    front, code_session = False, None


class FakeSounds:
    def __init__(self): self.played = []
    def settings(self): return {}
    def play(self, moment, force=False): self.played.append(moment); return True


class Clock:
    """Stands in for time.time() inside the bridge."""
    def __init__(self, t): self.t = t
    def __call__(self): return self.t
    def advance(self, s): self.t += s


class BridgeTest(unittest.TestCase):
    def setUp(self):
        for f in os.listdir(HOME):
            os.remove(os.path.join(HOME, f))
        self.clock = Clock(NOON)
        p = mock.patch.object(bridge.time, "time", self.clock)
        p.start(); self.addCleanup(p.stop)
        self.b = self.make()

    def make(self):
        return bridge.Buddy(dev=FakeDevice(), focus=FakeFocus(), sounds=FakeSounds(), start=False)

    def hook(self, ev, sid, **extra):
        self.b.hook({"hook_event_name": ev, "session_id": sid, "cwd": "/x", **extra})

    def mood(self):
        return self.b.mood()


class MoodRules(BridgeTest):
    def test_idle_with_nothing_going_on(self):
        self.assertEqual(self.mood(), "idle")

    def test_working_after_a_prompt(self):
        self.hook("UserPromptSubmit", "a")
        self.assertEqual(self.mood(), "working")

    def test_needs_you_beats_working(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("UserPromptSubmit", "b")
        self.hook("PermissionRequest", "b")
        self.assertEqual(self.mood(), "alert")
        c = self.b.counts_locked(self.clock())
        self.assertEqual((c["working"], c["alert"]), (1, 1))

    def test_question_tool_counts_as_needs_you(self):
        self.hook("PreToolUse", "a", tool_name="AskUserQuestion")
        self.assertEqual(self.mood(), "alert")

    def test_answering_goes_back_to_work(self):
        self.hook("PermissionRequest", "a")
        self.hook("PostToolUse", "a")
        self.assertEqual(self.mood(), "working")

    def test_finish_while_others_busy_is_a_short_celebration(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("UserPromptSubmit", "b")
        self.hook("Stop", "b")
        self.assertEqual(self.mood(), "done")
        self.clock.advance(bridge.CELEBRATE_SECS + 0.1)
        self.assertEqual(self.mood(), "working")

    def test_finish_when_quiet_celebrates_longer_then_waits_to_be_seen(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("Stop", "a")
        self.clock.advance(bridge.CELEBRATE_SECS + 0.1)
        self.assertEqual(self.mood(), "done")
        self.clock.advance(bridge.DONE_SECS)
        self.assertEqual(self.mood(), "awake")                 # finished but you haven't looked
        self.assertEqual(self.b.counts_locked(self.clock())["unseen"], 1)

    def test_next_prompt_marks_result_seen(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("Stop", "a")
        self.clock.advance(bridge.DONE_SECS + 1)
        self.hook("UserPromptSubmit", "a")
        self.assertEqual(self.b.counts_locked(self.clock())["unseen"], 0)

    def test_unseen_mark_expires(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("Stop", "a")
        self.clock.advance(bridge.UNSEEN_SECS + 1)
        self.assertEqual(self.mood(), "idle")

    def test_silent_working_session_goes_stale(self):
        self.hook("UserPromptSubmit", "a")
        self.clock.advance(bridge.STALE["working"] + 1)
        self.assertEqual(self.mood(), "idle")

    def test_session_end_forgets_it(self):
        self.hook("PermissionRequest", "a")
        self.hook("SessionEnd", "a")
        self.assertEqual(self.mood(), "idle")

    def test_failure_never_interrupts_needs_you(self):
        self.hook("PermissionRequest", "a")
        self.hook("PostToolUseFailure", "b")
        self.assertFalse(any(c.startswith("e oops") for c in self.b.dev.sent))

    def test_failure_while_working_plays_oops(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("PostToolUseFailure", "a")
        self.assertIn("e oops", self.b.dev.sent)

    def test_tap_snoozes_needs_you_but_keeps_the_count(self):
        self.hook("PermissionRequest", "a")
        self.b.tapped()
        self.assertNotEqual(self.mood(), "alert")
        self.assertEqual(self.b.counts_locked(self.clock())["alert"], 1)
        self.clock.advance(bridge.TAP_SNOOZE + 1)
        self.assertEqual(self.mood(), "alert")

    def test_night(self):
        self.clock.t = NOON + 13 * 3600                         # 01:00
        self.assertEqual(self.mood(), "night")

    def test_night_is_midnight_to_eight(self):
        for hour, want in ((23, "idle"), (0, "night"), (7, "night"), (8, "idle")):
            self.clock.t = NOON + (hour - 12) % 24 * 3600 + 30 * 24 * 3600   # well after anything happened
            self.b.last_active = self.clock.t - 20 * 60                       # with you still around
            self.assertEqual(self.mood(), want, f"{hour}:00")

    def test_by_day_it_sleeps_when_you_have_been_gone_a_while(self):
        self.assertEqual(self.mood(), "idle")                   # the bridge's start counts as you being there
        self.clock.advance(bridge.AWAY_SLEEP + 1)
        self.assertEqual(self.mood(), "night")
        self.hook("UserPromptSubmit", "a")                      # back: awake and at work
        self.assertEqual(self.mood(), "working")

    def test_regular_sleep_for_a_few_minutes_before_night(self):
        self.clock.t = NOON + 13 * 3600                         # 01:00, busy
        self.hook("PermissionRequest", "a")
        self.assertEqual(self.mood(), "alert")
        self.hook("SessionEnd", "a")
        self.clock.advance(4 * 60)
        self.assertEqual(self.mood(), "idle")                   # just been up: plain sleep first
        self.clock.advance(2 * 60)
        self.assertEqual(self.mood(), "night")                  # then the blanket comes up


class Meetings(BridgeTest):
    """A meeting coming up: the colour slides to blue over its last ten minutes and the meeting mood plays at its start.
    The board is told nothing else (Lump's meeting prep, a flag that made a tap play it, left with his taps)."""
    def meeting_in(self, secs):
        with open(bridge.MEETINGS_FILE, "w") as f:
            json.dump([{"start": self.clock() + secs, "title": "standup"}], f)

    def colours(self):
        return [c[2:] for c in self.b.dev.sent if c.startswith("c ")]

    def test_the_countdown_colour_then_the_meeting_mood(self):
        self.meeting_in(30 * 60)
        self.b.update()
        self.clock.advance(25 * 60); self.b.update()              # 5 minutes to go: half way to blue
        self.clock.advance(5 * 60 + 10); self.b.update()           # it's time
        self.assertEqual(self.colours()[0], bridge.DEFAULT_COLOUR)
        self.assertNotIn(self.colours()[1], (bridge.DEFAULT_COLOUR, bridge.MEETING_COLOUR))
        self.assertEqual(self.colours()[-1], bridge.MEETING_COLOUR)
        self.assertEqual(self.mood(), "meeting")
        self.assertFalse(any(c.startswith("p ") for c in self.b.dev.sent))

    def test_a_tap_at_the_alarm_silences_it(self):
        self.meeting_in(-5)
        self.assertEqual(self.mood(), "meeting")
        self.b.tapped()
        self.assertNotEqual(self.mood(), "meeting")


class PlayOnRequest(BridgeTest):
    """POST /play: an act the art holds, played as the mind's are; "tap" and "fidget" for the board to choose one."""
    def setUp(self):
        super().setUp()
        self.b.acts = ["hello", "tap_hello", "fidget_look"]

    def test_an_act_of_the_art_plays_and_the_mood_is_reasserted_after(self):
        self.assertTrue(self.b.play("Hello\n"))
        self.assertEqual(self.b.dev.sent[-1], "e hello")
        self.assertGreater(self.b.resync_at, 0)

    def test_tap_and_fidget_are_the_boards_choice(self):
        self.b.play("tap"); self.assertEqual(self.b.dev.sent[-1], "e tap")
        self.b.play("fidget"); self.assertEqual(self.b.dev.sent[-1], "e fidget")

    def test_an_act_the_art_lacks_or_anything_else_sends_nothing(self):
        before = list(self.b.dev.sent)
        for name in ("tap_shock", "disco", "e tap; rm -rf", ""):
            self.assertIsNone(self.b.play(name), name)
        self.assertEqual(self.b.dev.sent, before)

    def test_playing_is_not_a_tap(self):
        self.hook("PermissionRequest", "a")
        self.b.play("tap")
        self.assertEqual(self.mood(), "alert")

    def test_no_board_reports_failure(self):
        self.b.dev.send = lambda cmd, quiet=False: False
        self.assertFalse(self.b.play("hello"))

    def test_what_it_lists(self):
        self.assertEqual(self.b.playable(), ["tap", "fidget", "hello", "tap_hello", "fidget_look"])
        self.b.acts = None                                      # the art not known: only the board's own choices
        self.assertEqual(self.b.playable(), ["tap", "fidget"])
        self.assertIsNone(self.b.play("hello"))


class ArtFile(unittest.TestCase):
    """The bridge reads the names of the art's acts from its header, as the board's parser does."""
    ARTS = [os.path.join(bridge.ROOT, "firmware", "data", "sage.bin"), os.path.join(bridge.EMULATOR_DIR, "testcard", "testcard.bin")]

    @unittest.skipUnless(shutil.which("node") or bridge.node_path(), "no node to run the emulator's parser")
    def test_the_same_acts_as_the_boards_parser(self):
        script = ("const { Board, EVENT } = await import(process.argv[1]); const fs = await import('node:fs');"
                  "const buf = new Uint8Array(fs.readFileSync(process.argv[2])), b = new Board({});"
                  "if (!b.parseArt(buf, buf.length, 0)) process.exit(1);"
                  "console.log(JSON.stringify([...Array(b.A.nSeqs).keys()].filter(i => b.A.kind[i] === EVENT).map(i => b.A.name[i])));")
        for art in self.ARTS:
            out = subprocess.run([bridge.node_path(), "--input-type=module", "-e", script, os.path.join(bridge.EMULATOR_DIR, "board.mjs"), art],
                                 capture_output=True, text=True, check=True).stdout
            self.assertEqual(bridge.art_acts(art), json.loads(out), art)

    def test_either_magic_and_nothing_else(self):
        with open(self.ARTS[1], "rb") as f:
            data = f.read()
        d = tempfile.mkdtemp(prefix="deskbuddy-art-")
        self.addCleanup(shutil.rmtree, d)
        for name, body in (("sage.bin", b"SAGE" + data[4:]), ("other.bin", b"XXXX" + data[4:]), ("cut.bin", data[:200])):
            with open(os.path.join(d, name), "wb") as f:
                f.write(body)
        self.assertEqual(bridge.art_acts(os.path.join(d, "sage.bin")), bridge.art_acts(self.ARTS[1]))
        self.assertIn("hello", bridge.art_acts(os.path.join(d, "sage.bin")))
        self.assertIsNone(bridge.art_acts(os.path.join(d, "other.bin")))
        self.assertIsNone(bridge.art_acts(os.path.join(d, "cut.bin")))
        self.assertIsNone(bridge.art_acts(os.path.join(d, "missing.bin")))

    def test_the_bridge_knows_the_art_it_is_given(self):
        b = bridge.Buddy(dev=FakeDevice(), focus=FakeFocus(), sounds=FakeSounds(), start=False, art=self.ARTS[1])
        self.assertEqual(b.acts, bridge.art_acts(self.ARTS[1]))
        self.assertIsNone(bridge.Buddy(dev=FakeDevice(), focus=FakeFocus(), sounds=FakeSounds(), start=False).acts)


class AppWatcher(BridgeTest):
    """Chat/Cowork state read from the Claude app's screen."""
    def snap(self, title, buttons=(), statuses=()):
        self.b_pages.snapshot({"trusted": True, "pages": {title: {"buttons": list(buttons), "statuses": list(statuses), "markers": []}}})

    def setUp(self):
        super().setUp()
        self.b_pages = bridge.AppPages(self.b)

    def test_claudes_stop_button_means_a_chat_is_working(self):
        self.snap("Planning - Claude", buttons=["Stop response"])
        self.assertEqual(self.mood(), "working")

    def test_a_web_page_with_its_own_stop_button_is_not_a_chat(self):
        self.snap("Sound check", buttons=["Play all", "Stop"])
        self.assertEqual(self.mood(), "idle")


class Heartbeat(BridgeTest):
    def beats(self):
        return [c for c in self.b.dev.sent if c.startswith("h ")]

    def test_heartbeat_carries_time_of_day(self):
        self.b.tick(self.clock())
        self.assertEqual(self.beats(), ["h 43200"])             # noon

    def test_heartbeat_is_paced(self):
        self.b.tick(self.clock())
        self.clock.advance(5); self.b.tick(self.clock())
        self.assertEqual(len(self.beats()), 1)
        self.clock.advance(bridge.HEARTBEAT_EVERY); self.b.tick(self.clock())
        self.assertEqual(len(self.beats()), 2)

    def test_resend_beats_straight_away(self):
        self.b.tick(self.clock())
        self.clock.advance(1)
        self.b.resend()
        self.b.tick(self.clock())
        self.assertEqual(len(self.beats()), 2)

    def test_resend_repeats_mood_colour_and_overlay(self):
        self.b.update()
        self.b.dev.sent.clear()
        self.b.resend()
        kinds = {c.split()[0] for c in self.b.dev.sent}
        self.assertTrue({"s", "c", "o"} <= kinds, self.b.dev.sent)

    def test_a_broken_sound_doesnt_stop_heartbeat_or_saving(self):
        with mock.patch.object(self.b, "sound_tick", side_effect=RuntimeError("boom")):
            self.b.tick(self.clock())
        self.assertEqual(len(self.beats()), 1)
        self.assertTrue(os.path.exists(bridge.STATE_FILE))


class SavedState(BridgeTest):
    def test_sessions_survive_a_restart(self):
        self.hook("PermissionRequest", "a")
        self.hook("UserPromptSubmit", "b")
        self.b.save_state()
        again = self.make()
        self.assertEqual(again.mood(), "alert")
        self.assertEqual(set(again.sessions), {"a", "b"})

    def test_app_sessions_and_old_ones_are_not_restored(self):
        self.b.external("app:Some chat", "working")
        self.hook("UserPromptSubmit", "old")
        self.b.save_state()
        self.clock.advance(bridge.FORGET + 1)
        again = self.make()
        self.assertEqual(again.sessions, {})

    def test_no_hello_after_a_quick_restart(self):
        self.hook("UserPromptSubmit", "a")
        self.b.save_state()
        again = self.make()
        again.dev.sent.clear()
        again.hook({"hook_event_name": "SessionStart", "session_id": "b", "source": "startup"})
        self.assertNotIn("e hello", again.dev.sent)

    def test_unreadable_state_is_ignored(self):
        with open(bridge.STATE_FILE, "w") as f:
            f.write("{not json")
        self.assertEqual(self.make().sessions, {})

    def test_only_writes_when_something_changed(self):
        self.b.save_state()
        m = os.path.getmtime(bridge.STATE_FILE)
        os.utime(bridge.STATE_FILE, (m - 100, m - 100))
        self.b.save_state()
        self.assertEqual(os.path.getmtime(bridge.STATE_FILE), m - 100)


class UntrustedTypes(BridgeTest):
    """What comes in over HTTP and back from state.json is checked before any arithmetic: one string where a number
    belongs once stopped every tick (the heartbeat with it), and state.json carried it across restarts."""
    BAD = {"rate_limits": {"five_hour": {"used_percentage": 10, "resets_at": "2026-12-07T00:00:00Z"}}}

    def ticks_go_on(self, b):
        b.dev.sent.clear()
        self.clock.advance(bridge.HEARTBEAT_EVERY)
        b.tick(self.clock())                                   # raises, as it did, if a reading is not a number
        self.assertTrue(any(c.startswith("h ") for c in b.dev.sent), b.dev.sent)
        b.update(force=True)
        b.status()

    def test_the_payload_that_stopped_the_heartbeat(self):
        import threading, urllib.request
        server = bridge.http.server.ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        with mock.patch.object(bridge, "buddy", self.b):
            req = urllib.request.Request(f"http://127.0.0.1:{server.server_address[1]}/usage", data=json.dumps(self.BAD).encode(),
                                         method="POST", headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as r:
                self.assertEqual(r.status, 204)
            for _ in range(200):
                if self.b.usage: break
                time.sleep(0.01)
        self.assertEqual(self.b.usage["five_hour"]["resets"], None, "the string is not kept")
        self.assertEqual(self.b.usage["five_hour"]["pct"], 10.0)
        self.ticks_go_on(self.b)
        self.b.save_state()
        self.ticks_go_on(self.make())                          # and a restart reads it back cleanly

    def test_a_percentage_must_be_a_number(self):
        for bad in ("80", True, None, float("nan"), float("inf"), [80], {"x": 1}):
            self.b.set_usage({"five_hour": {"used_percentage": bad, "resets_at": NOON + 60}})
        self.b.set_usage(["not", "a", "dict"])
        self.b.set_usage({"five_hour": "80%"})
        self.assertEqual(self.b.usage, {})
        self.b.set_usage({"five_hour": {"used_percentage": 250, "resets_at": NOON + 60}})
        self.assertEqual(self.b.usage["five_hour"]["pct"], 100.0, "a reading past the limit is the limit")
        self.ticks_go_on(self.b)

    def test_a_poisoned_state_file_loads_clean(self):
        with open(bridge.STATE_FILE, "w") as f:
            json.dump({"sessions": {"a": {"state": "alert", "t": "soon"}, "b": {"state": "working", "t": NOON, "unseen": "x", "cwd": 7},
                                    "c": {"state": "rm -rf", "t": NOON}, "d": ["not", "a", "session"]},
                       "usage": {"five_hour": {"pct": 10, "resets": "x", "t": NOON}, "seven_day": {"pct": "50", "t": NOON},
                                 "work:five_hour": {"pct": 20, "resets": NOON + 60, "t": NOON}},
                       "last_event": "yesterday", "last_active": None, "goodnight_night": 3,
                       "meeting_dismissed": [{"a": 1}, NOON], "meeting_alerted": "all", "letters": {"x": {"since": "now"}}}, f)
        b = self.make()
        self.assertEqual(b.sessions, {"b": {"state": "working", "t": NOON, "cwd": ""}})
        self.assertEqual(set(b.usage), {"work:five_hour"})
        self.assertEqual((b.last_event, b.last_active, b.goodnight_night, b.meeting_dismissed, b.meeting_alerted, b.letters),
                         (0.0, 0.0, None, {NOON}, set(), {}))
        self.ticks_go_on(b)
        for junk in ("[1, 2]", "null", '"text"'):
            with open(bridge.STATE_FILE, "w") as f:
                f.write(junk)
            self.ticks_go_on(self.make())

    def test_a_session_id_that_is_not_a_string(self):
        self.b.hook({"hook_event_name": "UserPromptSubmit", "session_id": 42, "cwd": ["a", "list"], "transcript_path": 7})
        self.assertIn("42", self.b.sessions)
        self.assertEqual(self.b.sessions["42"]["cwd"], "")
        self.b.save_state()
        self.ticks_go_on(self.b)
        self.ticks_go_on(self.make())


class PrivateRuntime(BridgeTest):
    """~/.desk-buddy is the owner's alone: the folder 0700, every file 0600, whoever writes it."""
    def mode(self, path):
        return os.stat(path).st_mode & 0o777

    def load(self, name):
        spec = importlib.util.spec_from_file_location(name, os.path.join(bridge.ROOT, "tools", name + ".py"))
        mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
        return mod

    def test_the_bridge_writes_its_files_for_its_owner_only(self):
        with open(bridge.STATE_FILE, "w") as f:
            f.write("{}")
        os.chmod(bridge.STATE_FILE, 0o644)                    # as an older bridge left it
        self.hook("UserPromptSubmit", "a")
        self.b.save_state()
        self.assertEqual(self.mode(bridge.STATE_FILE), 0o600)
        with mock.patch.object(bridge, "SOUNDS_FILE", os.path.join(HOME, "sounds.json")):
            bridge.Sounds().set_enabled(True)
            self.assertEqual(self.mode(bridge.SOUNDS_FILE), 0o600)
        path = os.path.join(HOME, "meetings.json")
        bridge.write_private(path, "[]")
        self.assertEqual(self.mode(path), 0o600)

    def test_the_log_and_its_rotations(self):
        path = os.path.join(HOME, "private.log")
        with open(path, "w"):
            pass
        os.chmod(path, 0o644)
        h = bridge.PrivateLog(path, maxBytes=200, backupCount=1)
        self.addCleanup(h.close)
        rec = logging.LogRecord("bridge", logging.INFO, __file__, 1, "x" * 150, None, None)
        for _ in range(3):
            h.emit(rec)
        self.assertEqual((self.mode(path), self.mode(path + ".1")), (0o600, 0o600))

    def test_wifi_setup_writes_the_config_for_its_owner_only(self):
        wifi = self.load("wifi_setup")
        home = tempfile.mkdtemp(prefix="deskbuddy-wifi-"); self.addCleanup(shutil.rmtree, home, True)
        os.chmod(home, 0o755)
        config = os.path.join(home, "config.json")
        with open(config, "w") as f:
            f.write("{}")
        os.chmod(config, 0o644)
        with mock.patch.object(wifi, "HOME", home), mock.patch.object(wifi, "CONFIG", config):
            wifi.save_config({"board_token": "0123456789abcdef01234567"})
        self.assertEqual((self.mode(home), self.mode(config)), (0o700, 0o600))
        with open(config) as f:
            self.assertEqual(json.load(f), {"board_token": "0123456789abcdef01234567"})

    def test_the_hooks_installer_keeps_the_runtime_private(self):
        hooks = self.load("install_hooks")
        runtime, claude = tempfile.mkdtemp(prefix="deskbuddy-rt-"), tempfile.mkdtemp(prefix="deskbuddy-claude-")
        self.addCleanup(shutil.rmtree, runtime, True); self.addCleanup(shutil.rmtree, claude, True)
        os.chmod(runtime, 0o755)
        with mock.patch.object(hooks, "RUNTIME", runtime), mock.patch.object(sys, "argv", ["install_hooks.py", "--config-dir", claude]), \
                mock.patch("builtins.print"):
            hooks.main()
        self.assertEqual((self.mode(runtime), self.mode(os.path.join(runtime, "statusline.sh"))), (0o700, 0o700))

    def test_the_installer_makes_the_runtime_and_its_login_items_private(self):
        with open(os.path.join(bridge.ROOT, "tools", "install_bridge.sh")) as f:
            sh = f.read()
        self.assertIn("\numask 077\n", sh)
        self.assertIn('chmod 700 "$RT"\nchmod -R go-rwx "$RT"', sh)
        self.assertEqual(sh.count("<key>Umask</key><integer>63</integer>"), 2, "both login items run with umask 077")
        self.assertIn("os.O_TRUNC, 0o600)", sh)


class DeviceLinks(unittest.TestCase):
    def device(self):
        d = bridge.Device.__new__(bridge.Device)               # no thread, no real ports
        d._last_err = {}
        return d

    def write_config(self, cfg):
        with open(bridge.CONFIG_FILE, "w") as f:
            json.dump(cfg, f)
        self.addCleanup(lambda: os.path.exists(bridge.CONFIG_FILE) and os.remove(bridge.CONFIG_FILE))

    def test_callback_errors_are_contained(self):
        def bad(): raise RuntimeError("boom")
        bridge.Device._call(bad)                                # must not raise

    def test_usb_first_then_wifi_when_paired(self):
        self.write_config({"board_token": "abcdef123456"})
        with mock.patch.object(bridge.Device, "usb_ports", staticmethod(lambda: ["/dev/cu.usbmodem1"])):
            self.assertEqual(self.device()._targets(), ["/dev/cu.usbmodem1", "socket://sage.local:4210"])

    def test_no_wifi_without_pairing(self):
        self.write_config({"calendar_ics": "x"})
        with mock.patch.object(bridge.Device, "usb_ports", staticmethod(lambda: [])):
            self.assertEqual(self.device()._targets(), [])

    def test_repeated_failures_are_logged_once(self):
        d = self.device()
        with self.assertLogs("bridge", "INFO") as logs:
            for _ in range(5): d._fail("socket://sage.local:4210", OSError("no route"))
            d._fail("socket://sage.local:4210", OSError("refused"))
        self.assertEqual(len(logs.output), 2)

    def test_the_board_is_read_while_a_reaction_still_waits(self):
        # a tap's reaction stuck (the mind slow to answer, a write that hangs, a stalled machine) must not hold up
        # reading what the board says next: the triple tap's "clock on" is read at once, and acted on after the tap
        hub, ready, handled, release, logged = bridge.Emulator(), threading.Event(), [], threading.Event(), {}
        def on_line(text):
            handled.append(text)
            if text == "tap":
                release.wait(5)
        def info(msg, *a):
            if msg == "board: %s":
                logged.setdefault(a[0], time.monotonic())
        def until(ok, secs=3):
            end = time.monotonic() + secs
            while not ok() and time.monotonic() < end:
                time.sleep(0.01)
            return ok()
        with mock.patch.object(bridge.Emulator, "WAIT_FOR_PAGE", 0.2), mock.patch.object(bridge.log, "info", side_effect=info):
            dev = bridge.Device(ready.set, on_line, emulator=hub)
            page, _ = hub.attach()
            self.addCleanup(hub.detach, page)
            self.assertTrue(ready.wait(5))
            hub.heard(page, b"tap\n")
            self.assertTrue(until(lambda: handled == ["tap"]))
            said = time.monotonic()
            hub.heard(page, b"taps 3\nclock on\n")
            self.assertTrue(until(lambda: "clock on" in logged), "the board's next lines waited on the tap's reaction")
            self.assertLess(logged["clock on"] - said, 1.0)
            self.assertEqual(handled, ["tap"])                  # still in the tap's reaction
            release.set()
            self.assertTrue(until(lambda: handled == ["tap", "clock on"]))      # then acted on, in order


class SoundTest(unittest.TestCase):
    """Sage's voice is not made yet: with no sounds.json it is silent; a moment switched on there plays its sound."""

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="deskbuddy-sounds-")
        self.addCleanup(shutil.rmtree, self.dir)
        self.cfg = os.path.join(self.dir, "sounds.json")
        for p in (mock.patch.object(bridge, "SOUNDS_DIR", self.dir), mock.patch.object(bridge, "SOUNDS_FILE", self.cfg)):
            p.start(); self.addCleanup(p.stop)
        self.s = bridge.Sounds()

    def write(self, cfg):
        with open(self.cfg, "w") as f: json.dump(cfg, f)
        os.utime(self.cfg, (time.time() + 1, time.time() + 1))

    def test_silent_without_sounds_json(self):
        with mock.patch.object(bridge.subprocess, "Popen") as popen:
            for m in ("needs_you", "thanks", "hello", "uh_oh", "goodnight"):
                self.assertFalse(self.s.play(m))
        popen.assert_not_called()

    def test_a_moment_switched_on_plays_its_sound_at_your_volume(self):
        self.write({"enabled": True, "volume": 0.4, "moments": {"thanks": {"on": True, "pick": ["a"]}}})
        open(os.path.join(self.dir, "thanks_a.wav"), "wb").close()
        with mock.patch.object(bridge.subprocess, "Popen") as popen:
            self.assertTrue(self.s.play("thanks"))
        self.assertEqual(popen.call_args[0][0], ["afplay", "-v", "0.4", os.path.join(self.dir, "thanks_a.wav")])

    def test_other_moments_wait_their_gap_but_needing_you_gets_through(self):
        self.write({"enabled": True, "moments": {m: {"on": True, "pick": ["a"]} for m in ("thanks", "on_it", "needs_you")}})
        for m in ("thanks", "on_it", "needs_you"):
            open(os.path.join(self.dir, f"{m}_a.wav"), "wb").close()
        with mock.patch.object(bridge.subprocess, "Popen"):
            self.assertTrue(self.s.play("thanks"))
            self.assertFalse(self.s.play("on_it"))
            self.assertTrue(self.s.play("needs_you"))

    def test_the_board_lines_the_bridge_reads(self):
        b = bridge.Buddy(dev=FakeDevice(), focus=FakeFocus(), sounds=FakeSounds(), start=False)
        b.clips_sent["ping"] = 1.0
        b.board_line("clip gone ping")
        self.assertNotIn("ping", b.clips_sent)
        b.board_line("gag tap_moon_idle")                         # Lump's gag sounds are gone: nothing to do
        self.assertEqual(b.sounds.played, [])


class FakeSlack:
    """Stands in for slack.com: a few users, DMs with them, unread counts and search results."""
    def __init__(self):
        self.users = [{"id": "UME", "name": "joe", "profile": {"display_name": "Joe"}},
                      {"id": "UBOSS", "name": "sam", "real_name": "Sam Boss", "profile": {"display_name": "Sam"}},
                      {"id": "UPAL", "name": "pat", "real_name": "Pat Pal", "profile": {}},
                      {"id": "UBOT", "name": "jira", "is_bot": True, "profile": {}}]
        self.ims = {"UBOSS": "DBOSS", "UPAL": "DPAL"}
        self.unread = {"DBOSS": 0, "DPAL": 0}
        self.latest = {"DBOSS": "1.0", "DPAL": "1.0"}
        self.found = {"to:me": [], "<@UME>": []}
        self.calls = []

    def __call__(self, method, **p):
        self.calls.append((method, p))
        if method == "auth.test": return {"ok": True, "user_id": "UME"}
        if method == "users.list": return {"ok": True, "members": self.users}
        if method == "users.conversations": return {"ok": True, "channels": [{"id": c, "user": u} for u, c in self.ims.items()]}
        if method == "conversations.info":
            ch = p["channel"]
            return {"ok": True, "channel": {"id": ch, "unread_count_display": self.unread[ch], "latest": {"ts": self.latest[ch]}, "last_read": "0"}}
        if method == "search.messages": return {"ok": True, "messages": {"matches": self.found[p["query"]]}}
        raise AssertionError("unexpected call " + method)

    def message(self, query, user, ts, ch="DPAL", im=True, **extra):
        self.found[query].insert(0, {"user": user, "ts": "%.6f" % ts, "channel": {"id": ch, "is_im": im}, "text": "secret words", **extra})


class SlackTest(BridgeTest):
    def setUp(self):
        super().setUp()
        with open(bridge.CONFIG_FILE, "w") as f:
            json.dump({"slack_token": "xoxp-test-token", "slack_vips": ["Sam Boss"]}, f)
        self.api = FakeSlack()
        self.w = bridge.SlackWatch(self.b, api=self.api, start=False)
        p = mock.patch.object(bridge.SlackWatch, "slack_in_front", staticmethod(lambda: self.in_slack))
        p.start(); self.addCleanup(p.stop)
        self.in_slack = False
        self.noticed = []
        real = self.b.slack_message
        def notice(sender, kind):
            ok = real(sender, kind)
            if ok: self.noticed.append((kind, sender))
            return ok
        self.b.slack_message = notice

    def poll(self):
        self.w.poll(self.clock())

    def notices(self):
        return len(self.noticed)

    def test_vip_dm_holds_a_letter_until_read(self):
        self.poll()
        self.assertEqual(self.mood(), "idle")
        self.api.unread["DBOSS"], self.api.latest["DBOSS"] = 1, "5.0"
        self.poll()
        self.assertEqual(self.mood(), "letter")
        self.b.update()
        self.assertIn("s letter", self.b.dev.sent)
        self.clock.advance(60); self.poll()
        self.assertEqual(self.mood(), "letter")            # still unread: still holding it
        self.api.unread["DBOSS"] = 0
        self.poll()
        self.assertEqual(self.mood(), "idle")              # read in Slack: put away

    def test_letter_beats_working_but_not_needs_you(self):
        self.hook("UserPromptSubmit", "a")
        self.api.unread["DBOSS"] = 1
        self.poll()
        self.assertEqual(self.mood(), "letter")
        self.hook("PermissionRequest", "a")
        self.assertEqual(self.mood(), "alert")
        self.hook("PostToolUse", "a")
        self.assertEqual(self.mood(), "letter")

    def test_letter_times_out_and_a_newer_message_brings_it_back(self):
        self.api.unread["DBOSS"], self.api.latest["DBOSS"] = 1, "5.0"
        self.poll()
        self.clock.advance(bridge.SLACK_VIP_HOLD + 1)
        self.b.last_active = self.clock()                   # you are around, so it is not asleep
        self.assertEqual(self.mood(), "idle")
        self.poll()                                         # same unread message: stays put away
        self.assertEqual(self.mood(), "idle")
        self.api.latest["DBOSS"] = "9.0"
        self.poll()
        self.assertEqual(self.mood(), "letter")

    def test_hold_time_comes_from_config(self):
        with open(bridge.CONFIG_FILE, "w") as f:
            json.dump({"slack_token": "xoxp-test-token", "slack_vips": ["Sam Boss"], "slack_vip_minutes": 5}, f)
        self.api.unread["DBOSS"] = 1
        self.poll()
        self.clock.advance(5 * 60 + 1)
        self.assertEqual(self.mood(), "idle")

    def test_letters_survive_a_restart(self):
        self.api.unread["DBOSS"] = 1
        self.poll(); self.b.save_state()
        self.b = self.make()
        self.assertEqual(self.mood(), "letter")

    def test_vips_matched_by_display_name_too(self):
        with open(bridge.CONFIG_FILE, "w") as f:
            json.dump({"slack_token": "xoxp-test-token", "slack_vips": ["sam"]}, f)
        self.api.unread["DBOSS"] = 1
        self.poll()
        self.assertEqual(self.mood(), "letter")

    def test_a_dm_or_mention_is_noticed_once_and_nothing_is_played_for_it(self):
        self.poll()
        self.clock.advance(30)
        self.api.message("to:me", "UPAL", self.clock() - 5)
        self.api.message("<@UME>", "UPAL", self.clock() - 3, ch="CGEN", im=False)
        self.poll()
        self.assertEqual(self.notices(), 1)
        self.clock.advance(30); self.poll()
        self.assertEqual(self.notices(), 1)                 # nothing new: no second notice
        self.clock.advance(bridge.MESSAGE_GAP)
        self.api.message("<@UME>", "UPAL", self.clock() - 1, ch="CGEN", im=False)
        self.poll()
        self.assertEqual(self.notices(), 2)
        self.assertFalse(any(c.startswith("e ") for c in self.b.dev.sent))   # Sage has no act for one yet

    def test_notices_are_rationed(self):
        self.api.message("to:me", "UPAL", self.clock() + 1)
        self.clock.advance(5); self.poll()
        self.api.message("to:me", "UPAL", self.clock() + 1)
        self.clock.advance(5); self.poll()
        self.assertEqual(self.notices(), 1)

    def test_none_for_own_bot_old_or_vip_messages(self):
        t = self.clock()
        self.api.message("to:me", "UME", t + 1)
        self.api.message("to:me", "UBOT", t + 2)
        self.api.message("to:me", "UPAL", t + 3, bot_id="B1")
        self.api.message("to:me", "UBOSS", t + 4, ch="DBOSS")
        self.clock.advance(10); self.poll()
        self.assertEqual(self.notices(), 0)
        self.w.seen = 0                                     # Mac asleep for an hour: stale messages
        self.api.found["to:me"] = []
        self.api.message("to:me", "UPAL", t - bridge.MESSAGE_FRESH - 60)
        self.poll()
        self.assertEqual(self.notices(), 0)

    def test_none_while_something_needs_you(self):
        self.hook("PermissionRequest", "a")
        self.api.message("to:me", "UPAL", self.clock() + 1)
        self.clock.advance(5); self.poll()
        self.assertEqual(self.notices(), 0)

    def test_none_while_youre_in_slack_and_letter_waits_a_poll(self):
        self.in_slack = True
        self.api.message("to:me", "UPAL", self.clock() + 1)
        self.api.unread["DBOSS"] = 1
        self.clock.advance(5); self.poll()
        self.assertEqual(self.notices(), 0)
        self.assertEqual(self.mood(), "idle")              # you may be reading it right now
        self.api.unread["DBOSS"] = 0
        self.poll()
        self.assertEqual(self.mood(), "idle")              # you did: no letter at all
        self.api.unread["DBOSS"], self.api.latest["DBOSS"] = 1, "7.0"
        self.poll(); self.poll()
        self.assertEqual(self.mood(), "letter")            # still unread a poll later: letter

    def test_only_searches_for_messages_to_you(self):
        self.poll()
        methods = {m for m, _ in self.api.calls}
        self.assertNotIn("conversations.history", methods)
        self.assertEqual({p["query"] for m, p in self.api.calls if m == "search.messages"}, {"to:me", "<@UME>"})
        self.assertEqual({p["channel"] for m, p in self.api.calls if m == "conversations.info"}, {"DBOSS"})   # only VIP DMs

    def test_without_a_token_nothing_is_called(self):
        with open(bridge.CONFIG_FILE, "w") as f:
            json.dump({}, f)
        self.poll()
        self.assertEqual(self.api.calls, [])

    def test_token_and_message_text_never_reach_the_log(self):
        self.api.message("to:me", "UPAL", self.clock() + 1)
        def boom(method, **p): raise RuntimeError("bad url https://slack.com/api/x token=xoxp-test-token")
        with self.assertLogs("bridge", level="INFO") as logs:
            self.clock.advance(5); self.poll()
            self.w.call = boom
            with mock.patch.object(bridge.time, "time", self.clock):
                try: self.w.poll(self.clock())
                except RuntimeError as e: self.w._fail(type(e).__name__ + ": " + str(e).replace(self.w.token, "<token>"))
        text = "\n".join(logs.output)
        self.assertNotIn("xoxp-test-token", text)
        self.assertNotIn("secret words", text)


WORK_TRANSCRIPT = "/Users/me/.claude-work/projects/-x/abc.jsonl"


class TwoAccounts(BridgeTest):
    """Personal and work Claude accounts running side by side, each its own copy of the app."""
    def copy(self, account, title=None, buttons=(), sidebar=()):
        c = {"account": account, "pages": {}, "sidebar": [{"row": r, "status": st} for r, st in sidebar], "tabs": [], "labels": []}
        if title: c["pages"][title] = {"buttons": list(buttons), "statuses": [], "markers": []}
        return c

    def setUp(self):
        super().setUp()
        self.pages = bridge.AppPages(self.b)
        self.b.app = self.pages

    def test_accounts_from_paths(self):
        self.assertEqual(bridge.account_of_config(WORK_TRANSCRIPT), "work")
        self.assertEqual(bridge.account_of_config("/Users/me/.claude/projects/-x/abc.jsonl"), "personal")
        self.assertEqual(bridge.account_of_config(None), "personal")
        self.assertEqual(bridge.account_of_data_dir("/Users/me/Library/Application Support/Claude-Work"), "work")
        self.assertEqual(bridge.account_of_data_dir("/Users/me/Library/Application Support/Claude"), "personal")

    def test_a_work_code_session_drives_sage(self):
        self.hook("UserPromptSubmit", "work1", transcript_path=WORK_TRANSCRIPT)
        self.assertEqual(self.mood(), "working")
        self.hook("PermissionRequest", "work1", transcript_path=WORK_TRANSCRIPT)
        self.assertEqual(self.mood(), "alert")
        self.hook("PostToolUse", "work1", transcript_path=WORK_TRANSCRIPT)
        self.hook("Stop", "work1", transcript_path=WORK_TRANSCRIPT)
        self.assertEqual(self.mood(), "done")
        self.assertEqual(self.b.status()["sessions"]["work1"]["account"], "work")

    def test_needs_you_in_either_account_wins(self):
        self.hook("UserPromptSubmit", "mine", transcript_path="/Users/me/.claude/projects/-x/m.jsonl")
        self.hook("PermissionRequest", "work1", transcript_path=WORK_TRANSCRIPT)
        self.assertEqual(self.mood(), "alert")
        self.assertEqual(self.b.status()["sessions"]["mine"]["account"], "personal")

    def test_usage_colour_follows_the_busier_account(self):
        self.b.set_usage({"five_hour": {"used_percentage": 30, "resets_at": NOON + 3600}})
        self.b.set_usage({"five_hour": {"used_percentage": 85, "resets_at": NOON + 3600}}, account="work")
        self.assertEqual(self.b.usage["five_hour"]["pct"], 30)
        self.assertEqual(self.b.usage["work:five_hour"]["pct"], 85)
        self.assertAlmostEqual(self.b.usage_frac(NOON), 0.85)

    def test_each_copy_of_the_app_has_its_own_chats(self):
        self.pages.snapshot({"trusted": True, "copies": [self.copy("personal", "Plans - Claude"),
                                                         self.copy("work", "Plans - Claude", buttons=["Stop response"])]})
        self.assertEqual(self.b.sessions["app:work:Plans"]["state"], "working")
        self.assertEqual(self.b.sessions["app:work:Plans"]["account"], "work")
        self.assertNotIn("app:Plans", self.b.sessions)
        self.assertEqual(self.mood(), "working")
        # the work copy quits: its conversation gets the short grace, the personal copy is untouched
        self.pages.snapshot({"trusted": True, "copies": [self.copy("personal", "Plans - Claude")]})
        self.assertEqual(self.b.sessions["app:work:Plans"]["stale"], bridge.AppPages.APP_STALE)

    def test_work_cowork_needing_you_from_the_sidebar(self):
        self.pages.snapshot({"trusted": True, "copies": [self.copy("work", sidebar=[("Quarterly deck", "Awaiting answer")])]})
        self.assertEqual(self.mood(), "alert")

    def test_an_older_helper_is_read_as_the_personal_copy(self):
        self.pages.snapshot({"trusted": True, "pages": {"Plans - Claude": {"buttons": ["Stop response"], "statuses": [], "markers": []}}})
        self.assertEqual(self.b.sessions["app:Plans"]["state"], "working")

    def test_a_chat_only_counts_as_seen_in_the_copy_in_front(self):
        self.pages.snapshot({"trusted": True, "copies": [self.copy("work", "Plans - Claude", buttons=["Stop response"])]})
        self.b.focus.front = True
        self.b.focus.account = "personal"                 # the work window is behind the personal one
        self.pages.snapshot({"trusted": True, "copies": [self.copy("work", "Plans - Claude")]})
        self.assertTrue(self.b.sessions["app:work:Plans"].get("unseen"))
        self.assertTrue(self.pages.showing("work:Plans", "work"))
        self.assertFalse(self.pages.showing("work:Plans", "personal"))

    def test_app_usage_ring_per_account(self):
        c = self.copy("work"); c["labels"] = ["Usage: Weekly · all models: 64%, Resets Mon 8:00 AM"]
        self.pages.snapshot({"trusted": True, "copies": [c]})
        self.assertEqual(self.b.usage["work:seven_day"]["pct"], 64)


class FocusAcrossAccounts(unittest.TestCase):
    """Which Code session is on screen, with both copies writing to the same log."""
    def setUp(self):
        self.support = tempfile.mkdtemp(prefix="deskbuddy-support-")
        for folder, local, cli in (("Claude", "local_aaa", "cli-personal"), ("Claude-Work", "local_bbb", "cli-work")):
            d = os.path.join(self.support, folder, "claude-code-sessions", "acct", "org")
            os.makedirs(d)
            with open(os.path.join(d, local + ".json"), "w") as f:
                json.dump({"cliSessionId": cli}, f)
        p = mock.patch.object(bridge.Focus, "SUPPORT", self.support)
        p.start(); self.addCleanup(p.stop)
        self.f = bridge.Focus(start=False)

    def test_each_copy_remembers_its_own_session(self):
        self.f.set_front("personal"); self.f._apply("local_aaa")
        self.f.set_front("work"); self.f._apply("local_bbb")
        self.assertEqual(self.f.code_session, "cli-work")
        self.f.set_front("personal")
        self.assertEqual(self.f.code_session, "cli-personal")

    def test_a_session_id_is_credited_to_its_own_copy_even_from_behind(self):
        self.f.set_front("personal"); self.f._apply("local_aaa")
        self.f._apply("local_bbb")                           # the work copy logged it in the background
        self.assertEqual(self.f.code_session, "cli-personal")
        self.assertEqual(self.f.focused["work"], "cli-work")

    def test_null_clears_the_copy_in_front(self):
        self.f.set_front("work"); self.f._apply("local_bbb"); self.f._apply("null")
        self.assertIsNone(self.f.code_session)
        self.f.set_front(None)                               # another app in front: remembers the last copy
        self.assertFalse(self.f.front)
        self.assertEqual(self.f.last_account, "work")

    def test_front_account_from_lsappinfo(self):
        with mock.patch.object(bridge, "account_of_pid", lambda pid: "work" if pid == 7 else "personal"):
            self.assertEqual(self.f._front_account('"CFBundleIdentifier"="com.anthropic.claudefordesktop"\n"pid"=7'), "work")
            self.assertEqual(self.f._front_account('"CFBundleIdentifier"="com.anthropic.claudefordesktop"\n"pid"=8'), "personal")
            self.assertIsNone(self.f._front_account('"CFBundleIdentifier"="com.apple.Terminal"\n"pid"=9'))



class FakeMind:
    """Stands in for Sage's mind: records what it is told and answers from a table of signal -> act."""
    acts = 31
    def __init__(self, plays=None, ready=True): self.told, self.plays, self.ready = [], plays or {}, ready
    def ask(self, signal, **context):
        self.told.append((signal, context))
        act = self.plays.get(signal)
        return {"play": act, "why": "the test's"} if act else {"why": "nothing in the test"}
    def keep_alive(self): pass
    def signals(self): return [s for s, _ in self.told]


class MindPath(BridgeTest):
    """With Sage's mind up, the bridge tells it what happened and plays what it chooses; the moods stay the bridge's."""
    plays = {"tests": "work_tests_fail", "done": "done_glider", "hello": "hello", "compact": "glyph_rain", "tap": "tap_hello",
             "idle": "fidget_glance", "waiting": "fidget_look", "usage": "holo_battery", "shake": "glyph_dissolve"}

    def make(self):
        return bridge.Buddy(dev=FakeDevice(), focus=FakeFocus(), sounds=FakeSounds(), start=False, mind=FakeMind(self.plays))

    def test_a_failing_test_command_plays_the_minds_act_instead_of_oops(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("PostToolUseFailure", "a", tool_name="Bash", tool_input={"command": "npm test"})
        self.assertEqual(self.b.mind.told[-1], ("tests", {"ok": False, "mood": "working"}))
        self.assertIn("e work_tests_fail", self.b.dev.sent)
        self.assertNotIn("e oops", self.b.dev.sent)
        self.assertNotIn("uh_oh", self.b.sounds.played)          # the act stands in for the plain oops, sound and all

    def test_the_mind_is_never_told_a_command_or_a_prompt(self):
        self.hook("UserPromptSubmit", "a", prompt="the secret prompt")
        self.hook("PostToolUse", "a", tool_name="Bash", tool_input={"command": "pytest tests/secret_place"},
                  tool_response={"stdout": "secret output"})
        self.hook("PostToolUse", "a", tool_name="Bash", tool_input={"command": "git push origin secret-branch"})
        self.assertEqual(self.b.mind.signals(), ["tests", "push"])
        self.assertNotIn("secret", json.dumps(self.b.mind.told))

    def test_each_kind_of_command(self):
        for cmd, ok, kind in (("cargo build --release", True, "build"), ("npm run build", False, "build"), ("git push", True, "push"),
                              ("yarn deploy", True, "deploy"), ("ruff check .", True, "lint"), ("git revert HEAD", True, "rollback"),
                              ("git commit -m 'make test pass, deploy, npm run build'", True, "commit")):
            self.b.mind.told.clear()
            self.hook("PostToolUse" if ok else "PostToolUseFailure", "a", tool_name="Bash", tool_input={"command": cmd})
            self.assertEqual(self.b.mind.told[0], (kind, {"ok": ok, "mood": self.b.mind.told[0][1]["mood"]}), cmd)
        self.b.mind.told.clear()
        self.hook("PostToolUseFailure", "a", tool_name="Bash", tool_input={"command": "git merge main"}, error="CONFLICT (content)")
        self.assertEqual(self.b.mind.signals()[0], "conflict")
        self.b.mind.told.clear()
        self.hook("PostToolUse", "a", tool_name="Bash", tool_input={"command": "ls -la"})
        self.assertEqual(self.b.mind.told, [])                   # nothing Sage reacts to
        self.hook("PostToolUseFailure", "a", tool_name="Bash", tool_input={"command": "git commit -m x"})
        self.assertNotIn("commit", self.b.mind.signals())        # a commit that failed is no commit

    def test_a_quiet_stop_is_a_celebration_played_after_the_mood(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("Stop", "a")
        self.assertEqual(self.b.mind.told[-1], ("done", {"busy": False, "mood": "done"}))
        sent = self.b.dev.sent
        self.assertLess(sent.index("s done"), sent.index("e done_glider"))   # an act sent before the mood would be lost

    def test_a_stop_with_other_work_going_on_says_so(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("UserPromptSubmit", "b")
        self.hook("Stop", "b")
        self.assertEqual(self.b.mind.told[-1][1]["busy"], True)

    def test_hello_after_a_long_quiet_and_compaction(self):
        self.hook("SessionStart", "a", source="startup")
        self.assertEqual(self.b.mind.signals(), ["hello"])
        self.assertIn("e hello", self.b.dev.sent)
        self.assertIn("hello", self.b.sounds.played)
        self.hook("PreCompact", "a", trigger="auto")
        self.assertEqual(self.b.mind.signals()[-1], "compact")
        self.assertIn("e glyph_rain", self.b.dev.sent)

    def test_a_failure_it_has_no_act_for_plays_nothing_but_keeps_the_voice(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("PostToolUseFailure", "a", tool_name="Edit")
        self.assertEqual(self.b.mind.signals()[-1], "oops")
        self.assertNotIn("e oops", self.b.dev.sent)              # Sage has no act for it yet
        self.assertIn("uh_oh", self.b.sounds.played)

    def test_a_shake_from_the_board_is_told_and_played(self):
        self.b.board_line("shake")
        self.assertEqual(self.b.mind.told[-1][0], "shake")
        self.assertIn("e glyph_dissolve", self.b.dev.sent)
        self.assertGreaterEqual(self.b.last_active, self.clock())   # you moved it: you are there

    def test_a_short_shake_tells_the_mind_how_long(self):
        self.b.board_line("shake 1.8")
        self.assertEqual(self.b.mind.told[-1][0], "shake")
        self.assertEqual(self.b.mind.told[-1][1]["seconds"], 1.8)

    def test_a_short_shake_with_no_mind_is_dizzy(self):
        with mock.patch.object(self.b, "mind_up", return_value=False):
            self.b.board_line("shake 1.2")
        self.assertIn("e tap_dizzy", self.b.dev.sent)

    def test_a_shake_with_no_mind_dissolves_and_forms(self):
        self.b.mind.ready = False
        with mock.patch.object(self.b, "mind_up", return_value=False):
            self.b.board_line("shake 3.0")
        self.assertIn("e glyph_dissolve", self.b.dev.sent)

    def test_moved_while_asleep_tells_the_mind_it_was_asleep_and_wakes_it(self):
        self.clock.advance(bridge.AWAY_SLEEP + 1)               # nobody around: asleep by day
        self.assertEqual(self.mood(), "night")
        self.b.board_line("moved 0.45")
        self.assertEqual(self.b.mind.told[-1], ("moved", {"strength": 0.45, "battery": None, "mood": "night"}))
        self.assertEqual(self.mood(), "idle")                   # awake now

    def test_a_tap_while_asleep_tells_the_mind_it_was_asleep(self):
        self.clock.advance(bridge.AWAY_SLEEP + 1)
        self.b.tapped()
        self.assertEqual(self.b.mind.told[-1][1]["mood"], "night")
        self.assertEqual(self.mood(), "idle")

    def test_a_shake_while_asleep_tells_the_mind_it_was_asleep(self):
        self.clock.advance(bridge.AWAY_SLEEP + 1)
        self.b.board_line("shake 1.5")
        self.assertEqual(self.b.mind.told[-1][1]["mood"], "night")

    def test_a_nap_sleeps_through_work_until_a_move_wakes_it(self):
        self.hook("UserPromptSubmit", "a")
        self.b.nap()
        self.assertEqual(self.mood(), "night")
        self.b.board_line("moved 0.2")
        self.assertEqual(self.b.mind.told[-1][1]["mood"], "night")
        self.assertEqual(self.mood(), "working")

    def test_a_nap_gives_way_when_something_needs_you(self):
        self.b.nap()
        self.hook("PermissionRequest", "a")
        self.assertEqual(self.mood(), "alert")

    def test_spun_is_told_with_how_many_turns(self):
        self.b.board_line("spun 2.5")
        self.assertEqual(self.b.mind.told[-1], ("spun", {"turns": 2.5, "battery": None, "mood": "idle"}))

    def test_spun_with_no_mind_is_dizzy(self):
        with mock.patch.object(self.b, "mind_up", return_value=False):
            self.b.board_line("spun 1.0")
        self.assertIn("e tap_dizzy", self.b.dev.sent)

    def test_a_tap_is_told_with_its_battery(self):
        self.b.set_usage({"five_hour": {"used_percentage": 80, "resets_at": NOON + 3600}})
        self.b.tapped()
        self.assertEqual(self.b.mind.told[-1], ("tap", {"battery": 0.2, "mood": "idle"}))
        self.assertIn("e tap_hello", self.b.dev.sent)
        self.assertNotIn("e tap", self.b.dev.sent)               # the mind's choice, and the board's none

    def test_a_tap_the_mind_answers_with_nothing_plays_nothing(self):
        self.b.mind.plays = {}                                   # cross, or its patience run out with no act
        self.b.tapped()
        self.assertFalse(any(c.startswith("e ") for c in self.b.dev.sent))

    def test_its_battery_is_told_when_it_changes(self):
        usage = lambda pct: self.b.set_usage({"five_hour": {"used_percentage": pct, "resets_at": NOON + 3600}})
        usage(30); usage(30); usage(80)
        self.assertEqual([c["battery"] for s, c in self.b.mind.told if s == "usage"], [0.7, 0.2])

    def test_idle_asks_the_mind_and_plays_its_choice(self):
        self.b.last_active = self.clock()
        self.clock.advance(bridge.IDLE_EVERY[1] + 1)
        with mock.patch.object(bridge.threading, "Thread") as thread:
            self.b.idle_tick(self.clock())
        thread.assert_not_called()                               # nothing sent over Wi-Fi
        self.assertEqual(self.b.mind.told[-1], ("idle", {"around": True, "late": False, "mood": "idle"}))
        self.assertIn("e fidget_glance", self.b.dev.sent)
        self.assertNotIn("e fidget", self.b.dev.sent)

    def test_working_with_you_around_the_mind_is_told_the_kind_of_work_every_second(self):
        self.hook("UserPromptSubmit", "a")
        self.b.next_busy = 0
        for k in range(10 * 60):
            if k % 6 == 0: self.hook("PreToolUse", "a", tool_name="Read", tool_use_id=f"r{k}")    # the session keeps reading
            self.b.idle_tick(self.clock()); self.clock.advance(1)
        work = [c for s, c in self.b.mind.told if s == "work"]
        self.assertTrue(590 <= len(work) <= 600, len(work))
        self.assertEqual({c["kind"] for c in work}, {"read"})
        self.assertEqual({c["agents"] for c in work}, {0})
        self.assertNotIn("busy", self.b.mind.signals())          # around, the kind says what it does
        self.assertNotIn("idle", self.b.mind.signals())          # idling is for when nothing works

    def test_the_kind_of_work_by_the_tools_name(self):
        self.hook("UserPromptSubmit", "a")
        for tool, kind in (("Read", "read"), ("NotebookRead", "read"), ("Grep", "search"), ("Glob", "search"), ("WebFetch", "search"),
                           ("WebSearch", "search"), ("ToolSearch", "search"), ("Edit", "write"), ("Write", "write"), ("NotebookEdit", "write")):
            self.clock.advance(60)                               # (each alone in its window)
            self.hook("PreToolUse", "a", tool_name=tool, tool_use_id=tool)
            self.assertEqual(self.b.work_now_locked(self.clock()), kind, tool)
            self.hook("PostToolUse", "a", tool_name=tool, tool_use_id=tool)
        for tool in ("TodoWrite", "Skill", "AskUserQuestion", "mcp__x__y"):
            self.assertIsNone(bridge.work_kind({"tool_name": tool}), tool)

    def test_a_bash_command_by_its_first_program(self):
        for cmd, kind in (("cat notes.md", "read"), ("cd /x && head -5 f", "read"), ("sed -n 1,9p f", "read"), ("ls 2>/dev/null", "read"),
                          ("git status", "read"), ("git log --oneline", "search"), ("grep -rn foo .", "search"), ("FOO=1 rg x", "search"),
                          ("find . -name x", "search"), ("curl -s https://example.com", "search"), ("sed -i s/a/b/ f", "write"),
                          ("sed -Ei.bak s/a/b/ f", "write"), ("cat > f <<EOF", "write"), ("echo hi >> log.txt", "write"),
                          ("mkdir -p d && cp a b", "write"), ("nice -n 19 node bake.mjs", "run"), ("python3 - <<EOF", "run"),
                          ("echo hi 2>&1", "run"), ("npm test", "run"), ("git push", "run"), ("cat x | grep y && git commit -m 'z'", "run"),
                          ("cd /x", "run")):
            self.assertEqual(bridge.bash_work(cmd), kind, cmd)

    def test_the_main_sessions_calls_count_double_and_a_running_call_counts(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("PreToolUse", "a", tool_name="Read", tool_use_id="1", agent_id="ag1")
        self.hook("PostToolUse", "a", tool_name="Read", tool_use_id="1", agent_id="ag1")
        self.hook("PreToolUse", "a", tool_name="Grep", tool_use_id="2")
        self.hook("PostToolUse", "a", tool_name="Grep", tool_use_id="2")
        self.assertEqual(self.b.work_now_locked(self.clock()), "search")     # one of the main session's against one of an agent's
        self.hook("PreToolUse", "a", tool_name="Read", tool_use_id="3", agent_id="ag1")
        self.hook("PostToolUse", "a", tool_name="Read", tool_use_id="3", agent_id="ag1")
        self.assertEqual(self.b.work_now_locked(self.clock()), "read")       # a tie: the latest
        self.hook("PreToolUse", "a", tool_name="Bash", tool_input={"command": "make all"}, tool_use_id="4", agent_id="ag1")
        self.clock.advance(40)                                   # it runs on: still running, not thinking
        self.assertEqual(self.b.work_now_locked(self.clock()), "run")
        self.hook("PostToolUse", "a", tool_name="Bash", tool_input={"command": "make all"}, tool_use_id="4", agent_id="ag1")
        self.clock.advance(14)
        self.assertEqual(self.b.work_now_locked(self.clock()), "run")        # the last kind, until...
        self.clock.advance(1)
        self.assertEqual(self.b.work_now_locked(self.clock()), "think")      # ...nothing started or ran for 15 s

    def test_a_call_interrupted_ends_with_the_next_prompt(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("PreToolUse", "a", tool_name="Bash", tool_input={"command": "sleep 999"}, tool_use_id="1")
        self.clock.advance(30)
        self.assertEqual(self.b.work_now_locked(self.clock()), "run")
        self.hook("UserPromptSubmit", "a")                       # it never got its answer
        self.clock.advance(15)
        self.assertEqual(self.b.work_now_locked(self.clock()), "think")

    def test_a_real_minute_of_a_session(self):
        # A minute of a real session (a main session and its agents): kinds, seconds and how long each ran, as sheet 28
        # draws it; each kind made by a tool of its kind.
        TOOL = {"read": "Read", "search": "Grep", "write": "Edit", "run": "Bash", "delegate": "Agent"}
        minute = [(-24.2, "read", "s", 0), (-22.5, "read", "s", 0), (-20.8, "read", "s", 0), (-13.1, "search", "s", 0.4), (-7.1, "read", "m", 0),
                  (-6.4, "run", "s", 0.6), (-5.8, "read", "m", 0), (-1.4, "read", "s", 0), (0.0, "read", "s", 0), (0.0, "read", "s", 0),
                  (0.3, "read", "s", 0), (0.9, "search", "m", 0.5), (1.5, "read", "s", 0), (5.1, "read", "m", 0.4), (6.6, "read", "s", 0.5),
                  (16.0, "run", "s", 0.5), (16.2, "run", "m", 1.2), (43.9, "delegate", "m", 0.5), (48.4, "run", "s", 30.5), (49.2, "write", "s", 0.5),
                  (50.1, "read", "s", 0.4), (52.7, "read", "s", 0), (53.2, "read", "s", 0), (53.8, "read", "s", 0), (54.0, "read", "s", 0)]
        start = self.clock()
        self.hook("UserPromptSubmit", "a")
        hooks = []
        for i, (at, kind, who, ran) in enumerate(minute):
            extra = {"tool_name": TOOL[kind], "tool_use_id": f"t{i}", **({"agent_id": "ag1"} if who == "s" else {}),
                     **({"tool_input": {"command": "make"}} if kind == "run" else {})}
            hooks += [(at, "PreToolUse", extra), (at + ran, "PostToolUse", extra)]
        seen = {}
        for second in range(-25, 61):
            for at, ev, extra in sorted((h for h in hooks if second - 1 < h[0] <= second), key=lambda h: h[0]):
                self.clock.t = start + 25 + at
                self.hook(ev, "a", **extra)
            self.clock.t = start + 25 + second
            seen[second] = self.b.work_now_locked(self.clock())
        # (the last call ended at 17.4 s, so thinking from 32.4 s, until the run at 48.4 s that is still running at 60 s)
        self.assertEqual([seen[s] for s in (2, 10, 20, 32, 33, 40, 48, 49, 55, 60)],
                         ["read", "read", "run", "run", "think", "think", "think", "run", "read", "read"])
        self.assertIn(("work", {"kind": "delegate", "agents": 0, "mood": "working"}), self.b.mind.told)

    def test_agents_sent_out_and_back_are_told_at_once(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("PreToolUse", "a", tool_name="Agent", tool_use_id="1", tool_input={"prompt": "a secret brief"})
        self.assertEqual(self.b.mind.told[-1], ("work", {"kind": "delegate", "agents": 0, "mood": "working"}))
        self.hook("SubagentStart", "a", agent_id="ag1", agent_type="general-purpose")
        self.hook("SubagentStart", "a", agent_id="ag2", agent_type="Explore")
        self.assertEqual(len(self.b.agents), 2)
        self.hook("SubagentStop", "a", agent_id="ag1", agent_type="general-purpose", last_assistant_message="a secret report")
        self.assertEqual(self.b.mind.told[-1], ("work", {"kind": "returned", "agents": 1, "mood": "working"}))
        self.assertIsNone(self.b.work_now_locked(self.clock()))   # an agent going is not a tool call
        self.assertNotIn("secret", json.dumps(self.b.mind.told))

    def test_the_work_signal_is_never_told_a_path_a_command_or_an_output(self):
        self.hook("UserPromptSubmit", "a")
        for i, cmd in enumerate(("cat /secret/notes.md", "grep -rn secret .", "sed -i s/secret/x/ /secret/f", "make secret")):
            self.hook("PreToolUse", "a", tool_name="Bash", tool_input={"command": cmd}, tool_use_id=f"b{i}")
            self.hook("PostToolUse", "a", tool_name="Bash", tool_input={"command": cmd}, tool_use_id=f"b{i}", tool_response={"stdout": "secret"})
            self.b.next_work = 0
            self.b.idle_tick(self.clock()); self.clock.advance(1)
        self.hook("PreToolUse", "a", tool_name="Read", tool_input={"file_path": "/secret/x"}, tool_use_id="r")
        self.b.next_work = 0
        self.b.idle_tick(self.clock())
        self.assertEqual([c["kind"] for s, c in self.b.mind.told if s == "work"], ["read", "search", "write", "run", "read"])
        self.assertNotIn("secret", json.dumps(self.b.mind.told))

    def test_a_work_nothing_is_not_logged(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("PreToolUse", "a", tool_name="Read", tool_use_id="1")
        with mock.patch.object(bridge.log, "info") as info:
            for _ in range(5):
                self.b.next_work = 0
                self.b.idle_tick(self.clock()); self.clock.advance(1)
        self.assertFalse([c for c in info.call_args_list if c.args and str(c.args[0]).startswith("mind:")])

    def test_working_with_you_away_asks_less_often(self):
        self.hook("UserPromptSubmit", "a")
        self.b.last_active = self.clock() - 31 * 60              # the session goes on without you
        self.b.next_busy = 0
        for k in range(20 * 60):
            if k % 60 == 0: self.hook("PreToolUse", "a", tool_name="Read")    # it works on, with no prompt from you
            self.b.idle_tick(self.clock()); self.clock.advance(1)
        busy = [c for s, c in self.b.mind.told if s == "busy"]
        self.assertTrue(4 <= len(busy) <= 9 and not any(c["around"] for c in busy), busy)

    def test_late_at_night_and_away(self):
        one_am = time.mktime(time.struct_time((2026, 11, 12, 1, 0, 0, 0, 0, -1)))
        self.clock.t = one_am
        self.b.last_active = one_am - 60                         # still at it
        self.b.next_idle = 0
        self.b.idle_tick(self.clock())
        self.assertEqual(self.b.mind.told[-1][1]["late"], True)
        self.clock.advance(3600)                                 # gone for an hour: asleep, so no idling to tell
        self.b.next_idle = 0
        self.b.idle_tick(self.clock())
        self.assertEqual(len([s for s in self.b.mind.signals() if s == "idle"]), 1)

    def test_waiting_for_you_is_told_twice_a_minute(self):
        self.hook("PermissionRequest", "a")
        self.clock.advance(61)
        for k in range(40):
            self.b.idle_tick(self.clock()); self.clock.advance(1)
        self.assertEqual(self.b.mind.signals().count("waiting"), 2)
        self.assertEqual(self.b.mind.told[-1][1]["mood"], "alert")

    def test_a_nothing_is_logged_once(self):
        self.b.mind.plays = {}
        with mock.patch.object(bridge.log, "info") as info:
            for _ in range(3):
                self.hook("PostToolUseFailure", "a", tool_name="Edit")
        said = [c for c in info.call_args_list if c.args and c.args[0].startswith("mind:")]
        self.assertEqual(len(said), 1)

    def test_nothing_outside_the_contract_is_sent_to_it(self):
        self.assertIsNone(self.b.react("prompt", text="anything"))
        self.assertEqual(self.b.mind.told, [])

    def test_an_answer_that_is_not_an_acts_name_is_not_sent(self):
        self.b.mind.plays = {"tap": "tap_hello\ns night"}
        self.b.tapped()
        self.assertFalse(any("tap_hello" in c for c in self.b.dev.sent))


class EditorPath(BridgeTest):
    """What happens in VS Code (tools/vscode, POST /editor): a kind and nothing more, told to the mind as its signals."""
    def make(self):
        return bridge.Buddy(dev=FakeDevice(), focus=FakeFocus(), sounds=FakeSounds(), start=False, mind=FakeMind({"save": "fidget_antenna", "tests": "holo_tests"}))

    def told(self, *messages):
        self.b.mind.told.clear()
        for m in messages:
            msg, why = bridge.editor_message(m)
            self.assertIsNotNone(msg, why)
            self.b.editor(msg)
        return [(s, {k: v for k, v in c.items() if k != "mood"}) for s, c in self.b.mind.told]

    def test_only_a_kind_ok_a_count_and_a_window_come_in(self):
        for bad in (None, [], "save", {"kind": "save", "file": "/a/b.js"}, {"kind": "save", "path": "x"}, {"kind": "open"},
                    {"kind": "test", "ok": "yes"}, {"kind": "test", "ok": 1}, {"kind": "problems", "count": -1},
                    {"kind": "problems", "count": 2.5}, {"kind": "problems", "count": True}, {"kind": "problems", "count": 3, "window": "../x"},
                    {"kind": "command", "ok": False, "command": "rm -rf /"}, {"kind": "push", "branch": "main"}):
            self.assertIsNone(bridge.editor_message(bad)[0], bad)
        for good in ({"kind": "save"}, {"kind": "test", "ok": False}, {"kind": "problems", "count": 0, "window": "k3j9x2a"}):
            self.assertEqual(bridge.editor_message(good)[0], good)

    def test_each_kind_as_the_minds_signal(self):
        self.assertEqual(self.told({"kind": "test", "ok": False}, {"kind": "build", "ok": True}, {"kind": "commit"}, {"kind": "push"},
                                   {"kind": "command", "ok": False}, {"kind": "task", "ok": False}, {"kind": "command", "ok": True},
                                   {"kind": "save"}, {"kind": "debug_start"}, {"kind": "debug_end"}, {"kind": "test_start"}, {"kind": "build_start"}),
                         [("tests", {"ok": False}), ("build", {"ok": True}), ("commit", {"ok": True}), ("push", {"ok": True}), ("oops", {}), ("oops", {}),
                          ("save", {}), ("debug", {"phase": "start"}), ("debug", {"phase": "end"})])
        self.assertIn("e fidget_antenna", self.b.dev.sent)

    def test_the_errors_by_window_up_down_and_to_none(self):
        told = self.told({"kind": "problems", "count": 2, "window": "a"}, {"kind": "problems", "count": 5, "window": "a"},
                         {"kind": "problems", "count": 0, "window": "b"},                 # another window: where it starts
                         {"kind": "problems", "count": 1, "window": "a"}, {"kind": "problems", "count": 1, "window": "a"},
                         {"kind": "problems", "count": 0, "window": "a"})
        self.assertEqual(told, [("problems", {"count": 5, "change": "up"}), ("problems", {"count": 1, "change": "down"}),
                                ("problems", {"count": 0, "change": "clear"})])

    def test_the_route_on_this_machine_only(self):
        import threading, urllib.request, urllib.error
        server = bridge.http.server.ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        with mock.patch.object(bridge, "buddy", self.b):
            def post(body, headers={}):
                req = urllib.request.Request(f"http://127.0.0.1:{server.server_address[1]}/editor", data=body, method="POST",
                                             headers={"Content-Type": "application/json", **headers})
                try:
                    with urllib.request.urlopen(req, timeout=5) as r: return r.status
                except urllib.error.HTTPError as e: return e.code
            self.b.mind.told.clear()
            self.assertEqual(post(b'{"kind": "test", "ok": false}'), 204)
            for _ in range(200):                                 # (it answers first, so the editor never waits, then tells)
                if self.b.mind.told: break
                time.sleep(0.01)
            self.assertEqual(self.b.mind.told[0][0], "tests")
            self.assertEqual(post(b'{"kind": "save", "file": "/secret.js"}'), 400)
            self.assertEqual(post(b'not json'), 400)
            self.assertEqual(post(b'{"kind": "save", "pad": "' + b"x" * 600 + b'"}'), 400)
            self.assertEqual(post(b'{"kind": "save"}', {"Origin": "https://example.com"}), 403)   # another site's page
            time.sleep(0.2)
            self.assertEqual(len(self.b.mind.told), 1)
        self.assertNotIn("secret", json.dumps(self.b.mind.told))

    def test_the_extension_reads_tests_and_builds_by_the_bridges_own_patterns(self):
        with open(os.path.join(bridge.ROOT, "tools", "vscode", "kinds.js")) as f:
            kinds = f.read()
        tests = next(p for p, good, _ in bridge.COMMANDS if good == "tests")
        builds = next(p for p, good, _ in bridge.COMMANDS if good == "build")
        self.assertIn(f"const TESTS = /{tests}/;", kinds)
        self.assertIn(f"const BUILDS = /{builds}/;", kinds)


class PanelPieces(BridgeTest):
    """The panel in VS Code (tools/vscode): its stream, what plays, the clock and the replica's lines, the board's answers,
    wake, the settings it may change and never others, the mind switched at runtime."""
    def make(self):
        return bridge.Buddy(dev=FakeDevice(), focus=FakeFocus(), sounds=FakeSounds(), start=False, mind=FakeMind({"tests": "holo_tests", "save": "fidget_antenna"}))

    @staticmethod
    def drain(q):
        out = []
        while not q.empty():
            out.append(q.get_nowait())
        return out

    @staticmethod
    def raw():
        with open(bridge.CONFIG_FILE) as f:
            return f.read()

    def config(self):
        return json.loads(self.raw())

    def write_config(self, cfg):
        with open(bridge.CONFIG_FILE, "w") as f:
            f.write(cfg if isinstance(cfg, str) else json.dumps(cfg))

    def test_the_state_streamed_has_no_folder_name_or_letter(self):
        self.hook("UserPromptSubmit", "a")
        self.b.letters = {"D1": {"from": "Someone Secret", "ts": "1", "since": self.clock()}}
        q = self.b.listen()
        kind, state = q.get_nowait()
        self.assertEqual((kind, state["mood"], state["counts"]["working"]), ("state", "letter", 1))
        for k in ("sessions", "focus", "slack", "usage", "app_watcher"):
            self.assertNotIn(k, state)
        self.assertNotIn("/x", json.dumps(state)); self.assertNotIn("Secret", json.dumps(state))
        self.b.unlisten(q)
        self.assertFalse(self.b.streaming())

    def test_a_decision_with_where_it_came_from_and_what_plays(self):
        self.b.lengths = {"holo_tests": 7.5, "fidget_antenna": 1.7}
        q = self.b.listen(); self.drain(q)
        self.hook("UserPromptSubmit", "a")
        self.hook("PostToolUseFailure", "a", tool_name="Bash", tool_input={"command": "npm test"})
        d = next(d for k, d in self.drain(q) if k == "decision")
        self.assertEqual((d["signal"], d["act"], d["what"], d["source"]), ("tests", "holo_tests", "the test's", "claude"))
        playing = self.b.panel_state()["playing"]
        self.assertEqual((playing["act"], playing["length"]), ("holo_tests", 7.5))
        self.b.editor({"kind": "save"})
        self.assertEqual(self.b.decisions[-1]["source"], "editor")
        self.clock.advance(10)
        self.assertIsNone(self.b.panel_state()["playing"], "over once its length has gone")
        for _ in range(bridge.DECISIONS + 5):
            self.b.editor({"kind": "save"}); self.b.mind_said.clear()
        self.assertEqual(len(self.b.decisions), bridge.DECISIONS)

    def test_the_replica_gets_what_the_board_is_shown_and_follows_its_clock(self):
        q = self.b.listen(); self.drain(q)
        for cmd in ("s working", "e holo_read", "o 1 0 0", "h 52320", "c FF7A45", "C idle 0", "T 0.20", "w ssid\tsecret\ttoken\ttz", "D 1", "M 1", "?"):
            self.b.sent_line(cmd)
        self.assertEqual([d for k, d in self.drain(q) if k == "replica"], ["s working", "e holo_read", "o 1 0 0", "h 52320", "c FF7A45"])
        self.b.board_line("clock on")
        self.assertIn(("replica", "C on"), self.drain(q))
        self.assertEqual(self.b.panel_state()["clock"]["state"], "on")
        self.b.board_line("ok clock=off look=b idle=5 time=14:32")
        self.assertIn(("replica", "C off"), self.drain(q))
        self.assertEqual(self.b.panel_state()["clock"], {"state": "off", "look": "b", "idle": 5, "time": "14:32"})
        self.b.board_line("ok wifi=connected ssid=Secret Home ip=192.168.1.9 rssi=-58 clock=ntp client=1")
        self.assertEqual(self.b.panel_state()["board"]["wifi"], {"rssi": -58})
        self.b.board_line("fd holo_read 60 63118")
        self.assertIn(("readout", "fd holo_read 60 63118"), self.drain(q))

    def test_readout_lines_stay_out_of_the_log_while_streamed(self):
        hub, ready, lines = bridge.Emulator(), threading.Event(), []
        with mock.patch.object(bridge.Emulator, "WAIT_FOR_PAGE", 0.2):
            dev = bridge.Device(ready.set, lines.append, emulator=hub)
            page, _ = hub.attach()
            self.assertTrue(ready.wait(5))
            with mock.patch.object(bridge.log, "info") as info:
                dev.streaming = lambda: True
                hub.heard(page, b"fd holo_read 1 20000\nturn out=-48 net=2\n")
                for _ in range(100):
                    if len(lines) == 2: break
                    time.sleep(0.02)
                dev.streaming = lambda: False
                hub.heard(page, b"jolt g=0.34 ms=60\n")
                for _ in range(100):
                    if len(lines) == 3: break
                    time.sleep(0.02)
            logged = [c.args[1] for c in info.call_args_list if c.args and c.args[0] == "board: %s"]
            self.assertEqual(lines, ["fd holo_read 1 20000", "turn out=-48 net=2", "jolt g=0.34 ms=60"])
            self.assertEqual(logged, ["jolt g=0.34 ms=60"])
            sent = []
            dev.on_sent = sent.append
            self.assertTrue(dev.send("s working"))
            self.assertEqual(sent, ["s working"])
            hub.detach(page)

    def test_a_board_command_waits_for_the_boards_own_answer(self):
        b = self.b
        class Answering(FakeDevice):
            def send(self, cmd, quiet=False):
                self.sent.append(cmd)
                answer = {"C": "ok clock=on look=c idle=3 time=14:32", "D": "ok framelog=1", "T": "ok threshold=0.20g"}.get(cmd[0])
                if answer:
                    threading.Timer(0.05, b.board_line, ["ok mode=direct target=idle"]).start()      # (another answer first)
                    threading.Timer(0.1, b.board_line, [answer]).start()
                return True
        b.dev = Answering()
        self.assertEqual(b.board_command("C on"), (200, "ok clock=on look=c idle=3 time=14:32"))
        self.assertEqual(b.panel_state()["clock"]["state"], "on")
        self.assertEqual(b.board_command("D 1"), (200, "ok framelog=1"))
        self.assertTrue(b.panel_state()["readouts"]["frames"])
        self.assertEqual(b.board_command("T 0.2")[0], 200)
        for cmd in ("C", "e holo_read", "s night", "w ssid\tpw\ttok\ttz", "K", "X 3", "C idle 241", "T 9", "M 2", "C on; e x"):
            self.assertEqual(b.board_command(cmd)[0], 400, cmd)
        b.board_wait = 0.2
        self.assertEqual(b.board_command("M 1"), (504, "the board did not answer"))
        class Gone(FakeDevice):
            connected = False
            def send(self, cmd, quiet=False): return False
        b.dev = Gone()
        self.assertEqual(b.board_command("C off"), (503, "the board is not connected"))

    def test_the_readouts_stop_when_no_panel_reads_them(self):
        q = self.b.listen()
        self.b.readouts["frames"] = True
        self.b.unlisten(q)
        self.assertIn("D 0", self.b.dev.sent)
        self.assertFalse(self.b.readouts["frames"])

    def test_wake_ends_a_nap(self):
        self.b.nap()
        self.assertEqual(self.mood(), "night")
        self.b.wake()
        self.assertNotEqual(self.mood(), "night")

    def firmware(self, refuses_minutes=False):
        """A board answering as firmware/src/main.cpp does, a moment later; one that refuses "C idle" stands for a
        firmware that never knew it."""
        b = self.b
        class Firmware(FakeDevice):
            look, idle, g = "c", 3, 0.15
            def send(dev, cmd, quiet=False):
                dev.sent.append(cmd)
                answer = None
                if cmd.startswith("C idle "):
                    if refuses_minutes: answer = "err use: C [on|off|a|b|c]"
                    else: dev.idle = int(cmd[7:])
                elif cmd in ("C a", "C b", "C c"): dev.look = cmd[2]
                elif cmd.startswith("T "): dev.g = float(cmd[2:]); answer = f"ok threshold={dev.g:.2f}g"
                elif cmd == "i": answer = f"ok imu=on peak=0.00g taps=0 threshold={dev.g:.2f}g"
                if cmd.startswith("C ") and not answer:
                    answer = f"ok clock=off look={dev.look} idle={dev.idle} time=14:32"
                if answer:
                    threading.Timer(0.02, b.board_line, [answer]).start()
                return True
        b.dev, b.board_wait = Firmware(), 0.3
        return b.dev

    def test_the_tap_threshold_shown_is_the_boards_own(self):
        self.firmware()
        self.b.resend()
        self.assertIn("i", self.b.dev.sent)                  # asked as it connects: its answer says its threshold
        self.b.board_line("ok imu=on peak=0.00g taps=0 threshold=0.15g")
        self.assertEqual(self.b.settings()["tap_g"], 0.15)
        self.b.board_line("ok threshold=0.30g")              # and what it says to a T
        self.assertEqual(self.b.settings()["tap_g"], 0.3)

    def test_until_the_board_says_them_its_settings_are_not_known(self):
        # config.json says what the bridge gives the board, not what the board has: the panel shows the firmware's first
        # values as placeholders until the board says its own
        self.write_config({"clock_look": "a", "clock_idle": 9, "tap_g": 0.4})
        said = self.b.settings()
        self.assertEqual((said["clock_look"], said["clock_idle"], said["tap_g"]), (None, None, None))
        self.assertEqual(self.b.panel_state()["board_first"], {"clock_look": "c", "clock_idle": 3})
        self.b.board_line("ok clock=off look=a idle=9 time=14:32")
        said = self.b.settings()
        self.assertEqual((said["clock_look"], said["clock_idle"]), ("a", 9))
        self.b.board_line("clock on")                       # (a change of state keeps what it said of its look)
        self.assertEqual(self.b.settings()["clock_look"], "a")

    def test_a_setting_answers_with_what_the_board_took(self):
        self.firmware(refuses_minutes=True)
        code, said = self.b.set_settings({"clock_look": "b", "clock_idle": 5, "tap_g": 0.2})
        self.assertEqual(code, 200)
        self.assertEqual((said["clock_look"], said["tap_g"]), ("b", 0.2))
        self.assertEqual(said["clock_idle"], 3)             # it refused the minutes: still its own, not the 5 asked
        self.assertEqual(self.config()["clock_idle"], 5)    # (kept, for a board that takes them)

    def test_the_settings_it_may_change_kept_and_given_to_the_board(self):
        self.write_config({"slack_token": "xoxp-secret", "calendar_ics": "https://secret.example/cal", "slack_vips": ["Someone Secret"], "mind": "/x/mind/sage-mind.mjs"})
        self.firmware()
        code, said = self.b.set_settings({"tap_g": 0.2, "clock_look": "b", "clock_idle": 5, "slack_vip_minutes": 45})
        self.assertEqual(code, 200)
        self.assertEqual({k: said[k] for k in ("tap_g", "clock_look", "clock_idle", "slack_vip_minutes", "mind")}, {"tap_g": 0.2, "clock_look": "b", "clock_idle": 5, "slack_vip_minutes": 45, "mind": True})
        cfg = self.config()
        self.assertEqual((cfg["slack_token"], cfg["calendar_ics"], cfg["slack_vips"], cfg["mind"]), ("xoxp-secret", "https://secret.example/cal", ["Someone Secret"], "/x/mind/sage-mind.mjs"))
        self.assertEqual(os.stat(bridge.CONFIG_FILE).st_mode & 0o777, 0o600)
        for cmd in ("C b", "C idle 5", "T 0.20"):
            self.assertIn(cmd, self.b.dev.sent)
        self.assertNotIn("secret", json.dumps(self.b.settings()).lower())
        before = self.raw()
        for bad in ({"slack_token": "x"}, {"calendar_ics": "x"}, {"slack_vips": []}, {"tap_g": "0.2"}, {"tap_g": 9}, {"clock_look": "d"}, {"clock_idle": -1},
                    {"clock_idle": 2.5}, {"mind": 1}, {"slack_vip_minutes": True}, {}, [], None, {"tap_g": 0.2, "board_token": "x"}):
            self.assertEqual(self.b.set_settings(bad)[0], 400, bad)
        self.assertEqual(self.raw(), before, "nothing refused was written")

    def test_a_config_that_cannot_be_read_is_never_written_over(self):
        self.write_config("{not json, but a token: xoxp-secret")
        self.assertEqual(self.b.set_settings({"tap_g": 0.2})[0], 500)
        self.assertEqual(self.raw(), "{not json, but a token: xoxp-secret")

    def test_the_boards_settings_are_given_again_when_it_connects(self):
        self.write_config({"tap_g": 0.3, "clock_look": "c", "clock_idle": 0})
        self.b.dev.sent.clear()
        self.b.resend()
        self.assertTrue({"C c", "C idle 0", "T 0.30"} <= set(self.b.dev.sent), self.b.dev.sent)

    def test_the_mind_switched_off_and_on_without_a_restart(self):
        class Switching(FakeMind):
            proc, starts, stops, alive = object(), 0, 0, 0
            def stop(self): self.stops += 1; self.proc = None; self.ready = False
            def start(self): self.starts += 1; self.proc = object(); self.ready = True
            def keep_alive(self): self.alive += 1
        m = self.b.mind = Switching({"tests": "holo_tests"})
        self.assertEqual(self.b.set_settings({"mind": False})[0], 200)
        self.assertEqual((m.stops, self.b.mind_up(), self.config()["mind_off"]), (1, False, True))
        self.assertIsNone(self.b.react("tests", ok=False))
        self.b.tick(self.clock())
        self.assertEqual(m.alive, 0, "not started again while off")
        self.assertEqual(self.b.set_settings({"mind": True})[0], 200)
        self.assertEqual((m.starts, self.b.mind_up(), self.config()["mind_off"]), (1, True, False))
        self.b.mind, made = None, []
        self.b.mind_factory = lambda: made.append(1) or FakeMind()
        self.b.switch_mind(True)
        self.assertEqual(len(made), 1)

    def test_the_routes_on_this_machine_only(self):
        import urllib.request, urllib.error, http.client
        art = os.path.join(HOME, "art.bin")
        with open(art, "wb") as f: f.write(b"SAGE" + bytes(40))
        self.b.art_path = art
        server = bridge.http.server.ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        port = server.server_address[1]
        def call(method, path, body=None, headers={}):
            req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=body, method=method, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=5) as r: return r.status, r.read()
            except urllib.error.HTTPError as e: return e.code, e.read()
        with mock.patch.object(bridge, "buddy", self.b):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/events"); r = conn.getresponse()
            self.assertEqual((r.status, r.getheader("Content-Type")), (200, "text/event-stream"))
            first = r.fp.readline() + r.fp.readline() + r.fp.readline()
            self.assertTrue(first.startswith(b"event: state\ndata: {") and first.endswith(b"}\n\n"), first)
            self.b.board_line("fd holo_read 2 21000")
            self.assertEqual(r.fp.readline() + r.fp.readline(), b"event: readout\ndata: fd holo_read 2 21000\n")
            conn.close()
            self.assertEqual(call("POST", "/wake", b""), (200, b"ok"))
            self.assertEqual(call("POST", "/board", b"w ssid\tpw")[0], 400)
            self.assertEqual(call("POST", "/settings", b'{"slack_token": "x"}')[0], 400)
            code, body = call("GET", "/settings")
            self.assertEqual(code, 200); self.assertEqual(set(json.loads(body)), set(bridge.SETTINGS))
            self.assertEqual(call("GET", "/art"), (200, b"SAGE" + bytes(40)))
            self.assertEqual(call("GET", "/events", headers={"Origin": "https://example.com"})[0], 403)
            self.assertEqual(call("POST", "/settings", b'{"tap_g": 0.2}', {"Sec-Fetch-Site": "cross-site"})[0], 403)


class NothingWaitsOnTheMind(BridgeTest):
    """However long the mind takes to answer, a hook is answered at once (curl gives up after a second)."""

    def test_a_hook_is_answered_while_the_mind_takes_its_time(self):
        import urllib.request
        class Slow(FakeMind):
            def ask(self, signal, **context):
                time.sleep(2)
                return super().ask(signal, **context)
        self.b.mind = Slow({"oops": "work_oops"})
        server = bridge.http.server.ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        body = json.dumps({"hook_event_name": "PostToolUseFailure", "session_id": "a", "cwd": "/x"}).encode()
        with mock.patch.object(bridge, "buddy", self.b):
            t = time.monotonic()
            req = urllib.request.Request(f"http://127.0.0.1:{server.server_address[1]}/hook", data=body, method="POST",
                                         headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=5) as r:
                self.assertEqual(r.status, 204)
            self.assertLess(time.monotonic() - t, 1.0)
            end = time.monotonic() + 5
            while "e work_oops" not in self.b.dev.sent and time.monotonic() < end:
                time.sleep(0.02)
        self.assertIn("e work_oops", self.b.dev.sent)          # and its act played once the mind answered


class MindFallback(BridgeTest):
    """Without a mind, or with one that is not ready or does not answer: the plain events the art holds, and the board's
    own choice of a tap and a fidget."""
    def test_no_mind_plays_oops(self):
        self.hook("UserPromptSubmit", "a")
        self.hook("PostToolUseFailure", "a")
        self.assertIn("e oops", self.b.dev.sent)

    def test_no_mind_and_an_art_without_the_event_plays_nothing(self):
        self.b.acts = ["hello", "tap_hello"]                     # Sage's art has no oops
        self.hook("UserPromptSubmit", "a")
        self.hook("PostToolUseFailure", "a")
        self.assertFalse(any(c.startswith("e ") for c in self.b.dev.sent))
        self.assertIn("uh_oh", self.b.sounds.played)            # its moment is still told to the sounds

    def test_no_mind_the_board_chooses_a_tap_and_a_fidget(self):
        self.b.tapped()
        self.assertEqual(self.b.dev.sent[-1], "e tap")
        self.b.last_active = self.clock()
        self.clock.advance(bridge.IDLE_EVERY[1] + 1)
        self.b.idle_tick(self.clock())
        self.assertEqual(self.b.dev.sent[-1], "e fidget")

    def test_no_mind_waiting_and_commands_play_nothing(self):
        self.hook("PermissionRequest", "a")
        self.clock.advance(61)
        for k in range(40):
            self.b.idle_tick(self.clock()); self.clock.advance(1)
        self.hook("PostToolUse", "a", tool_name="Bash", tool_input={"command": "git push"})
        self.hook("Stop", "a")
        self.assertFalse(any(c.startswith("e ") for c in self.b.dev.sent), self.b.dev.sent)

    def test_a_mind_that_is_not_ready_is_not_asked(self):
        self.b.mind = FakeMind({"oops": "glyph_glitch"}, ready=False)
        self.hook("UserPromptSubmit", "a")
        self.hook("PostToolUseFailure", "a")
        self.assertEqual(self.b.mind.told, [])
        self.assertIn("e oops", self.b.dev.sent)

    def test_a_mind_that_does_not_answer_is_carried_on_without(self):
        class Silent(FakeMind):
            def ask(self, signal, **context): self.told.append((signal, context)); return None
        self.b.mind = Silent()
        self.hook("UserPromptSubmit", "a")
        self.hook("PostToolUseFailure", "a")
        self.assertEqual(self.b.mind.signals(), ["oops"])
        self.assertIn("e oops", self.b.dev.sent)
        self.hook("SessionEnd", "a")
        self.b.last_active = self.clock()
        self.clock.advance(bridge.IDLE_EVERY[1] + 1)
        self.b.idle_tick(self.clock())
        self.assertEqual(self.b.dev.sent[-1], "e fidget")         # the board's own choice


@unittest.skipUnless(bridge.node_path(), "no node to run Sage's mind")
class MindProcess(unittest.TestCase):
    """The real process: the bridge's side of the protocol, and what it does when the mind stops, stalls or is missing."""
    SAGE_BIN = os.path.join(bridge.ROOT, "firmware", "data", "sage.bin")

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="deskbuddy-mind-")
        self.minds = []

    def tearDown(self):
        for m in self.minds:
            m.stop()

    def mind(self, **kw):
        m = bridge.Mind(**kw)
        self.minds.append(m)
        return m

    def script(self, body, protocol=bridge.MIND_PROTOCOL):
        """A stand-in for the mind: answers the art, then does what body says with each signal s."""
        path = os.path.join(self.dir, "mind.mjs")
        with open(path, "w") as f:
            f.write("import { createInterface } from 'node:readline';\n"
                    "const say = (a) => process.stdout.write(JSON.stringify(a) + '\\n');\n"
                    "createInterface({ input: process.stdin }).on('line', (l) => { const s = JSON.parse(l);\n"
                    "  if (s.signal === 'art') return say({ id: s.id, protocol: %d, acts: 1, why: 'a stand-in' });\n" % protocol + body + "\n});\n")
        return path

    def ready(self, m, secs=5):
        end = time.time() + secs
        while time.time() < end and not m.ready:
            time.sleep(0.01)
        return m.ready

    def test_the_real_mind_reads_the_art_and_answers(self):
        m = self.mind(art=self.SAGE_BIN)
        self.assertTrue(self.ready(m))
        self.assertGreater(m.acts, 0)          # (as many as the committed art holds today, never written down here)
        self.assertEqual(m.ask("tap", mood="idle", battery=0.5)["play"], "tap_hello")
        d = m.ask("tests", ok=False, mood="working")
        self.assertIn(d["play"], ("work_tests_fail", "life_tests_fail", "holo_tests", "holo_screen_tests", "glyph_glitch"))
        self.assertIn("played 0 s ago", m.ask("tests", ok=False, mood="working")["why"])     # its cooldown
        self.assertIn("busy with", m.ask("tap", mood="idle")["why"])                        # work comes first

    def test_without_node_it_is_carried_on_without_and_said_once(self):
        with mock.patch.object(bridge.log, "info") as info:
            m = self.mind(art=self.SAGE_BIN, node=os.path.join(self.dir, "no-node"))
            m.retry_at = 0
            m.keep_alive(); m.retry_at = 0; m.keep_alive()
        self.assertFalse(m.ready)
        self.assertIsNone(m.ask("tap"))
        self.assertEqual([c.args[1] for c in info.call_args_list], ["no node to run it"])

    def test_one_that_stops_is_started_again_after_a_wait(self):
        clock = Clock(NOON)
        with mock.patch.object(bridge.time, "time", clock), mock.patch.object(bridge.log, "info") as info:
            m = self.mind(art="x", script=self.script("process.exit(3);"))
            self.assertTrue(self.ready(m))
            self.assertIsNone(m.ask("tap"))                      # it stopped on the way
            end = time.time() + 5
            while m.proc is not None and time.time() < end: time.sleep(0.01)
            self.assertIsNone(m.proc)
            self.assertGreater(m.retry_at, clock())
            m.keep_alive()
            self.assertIsNone(m.proc)                            # not before its wait is over
            clock.advance(bridge.MIND_RETRY[0] + 0.1)
            m.keep_alive()
            self.assertTrue(self.ready(m))
        said = [c.args[1] for c in info.call_args_list if c.args[0].startswith("mind: %s: carrying")]
        self.assertEqual(said, ["it stopped (exit 3)"])
        self.assertEqual(m.wait, bridge.MIND_RETRY[0])              # ready again: the next wait starts short

    def test_one_that_speaks_another_protocol_is_not_trusted(self):
        with mock.patch.object(bridge.log, "info") as info:
            m = self.mind(art="x", script=self.script("say({ id: s.id, play: 'hello', why: 'x' });", protocol=2))
            end = time.time() + 5
            while time.time() < end and not info.call_args_list: time.sleep(0.01)
        self.assertFalse(m.ready)
        self.assertIsNone(m.ask("hello"))
        self.assertIn("it speaks protocol 2, the bridge 1", [c.args[1] for c in info.call_args_list if len(c.args) > 1])

    def test_the_contract_every_signal_the_bridge_sends_is_the_minds_and_documented(self):
        kinds = {k for _, good, bad in bridge.COMMANDS for k in (good, bad) if k} | {"big_diff"}
        self.assertLessEqual(kinds, set(bridge.MIND_SIGNALS))
        with open(os.path.join(bridge.ROOT, "mind", "README.md")) as f:
            readme = f.read()
        self.assertIn(f"protocol {bridge.MIND_PROTOCOL})", readme)
        m = self.mind(art=self.SAGE_BIN)
        self.assertTrue(self.ready(m))
        for signal in bridge.MIND_SIGNALS:
            self.assertIn(f"`{signal}`", readme, signal)
            a = m.ask(signal, mood="idle", ok=True, busy=False, around=True, late=False, battery=0.5)
            self.assertNotEqual(a.get("why"), "not a signal it knows", signal)
            self.assertLessEqual(set(a), {"play", "why"}, signal)

    def test_one_too_slow_is_not_waited_for_and_is_started_again(self):
        m = self.mind(art="x", script=self.script("/* never answers */"), answer=0.05)
        self.assertTrue(self.ready(m))
        t = time.time()
        for _ in range(3):
            self.assertIsNone(m.ask("tap"))
        self.assertLess(time.time() - t, 1)
        self.assertIsNone(m.proc)                                # stuck: stopped, to be started again later
        self.assertGreater(m.retry_at, 0)

    def test_one_that_stops_reading_never_holds_up_its_caller(self):
        # it answers the art, then its thread blocks and it reads nothing more: what it is told fills the pipe, and a
        # write into a full pipe waits for ever, so the caller (the board's lines, a hook) must never be the one writing
        m = self.mind(art="x", script=self.script("Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);"), answer=0.05)
        self.assertTrue(self.ready(m))
        answers = []
        def ask():
            for _ in range(3):
                answers.append(m.ask("tap", note="x" * 100_000))      # (more than a pipe holds)
        t = threading.Thread(target=ask, daemon=True)
        t.start(); t.join(3)
        self.assertFalse(t.is_alive(), "a caller waited on a mind that stopped reading")
        self.assertEqual(answers, [None, None, None])
        self.assertIsNone(m.proc)                                # stuck: stopped, to be started again later

    def test_the_bridge_carries_on_when_the_mind_dies_in_a_hook(self):
        m = self.mind(art="x", script=self.script("process.exit(1);"))
        self.assertTrue(self.ready(m))
        clock = Clock(NOON)
        with mock.patch.object(bridge.time, "time", clock):
            b = bridge.Buddy(dev=FakeDevice(), focus=FakeFocus(), sounds=FakeSounds(), start=False, mind=m)
            b.hook({"hook_event_name": "UserPromptSubmit", "session_id": "a"})
            b.hook({"hook_event_name": "PostToolUseFailure", "session_id": "a"})
        self.assertIn("e oops", b.dev.sent)

if __name__ == "__main__":
    unittest.main()
