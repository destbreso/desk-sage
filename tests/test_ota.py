"""tools/ota.py against a fake board on 127.0.0.1: a new program only after the yes on the glass, a no reported plainly
and nothing sent, an older board that does not ask, and drawings that need no yes.

    python3 -m unittest discover -s tests
Nothing here reads ~/.desk-buddy: the config, the program and the drawings are temporary files.
"""
import contextlib, hashlib, http.server, importlib.util, io, json, os, shutil, sys, tempfile, threading, unittest
from unittest import mock

_spec = importlib.util.spec_from_file_location("ota", os.path.join(os.path.dirname(__file__), "..", "tools", "ota.py"))
ota = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ota)
TOKEN = "0123456789abcdef01234567"


class FakeBoard(http.server.BaseHTTPRequestHandler):
    """The board's update routes as firmware/src/main.cpp answers them; `answer` is what the glass will say."""
    confirm, answer, polls, asked, got = True, "yes", 0, 0, []

    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="text/plain"):
        data = body.encode() if isinstance(body, str) else json.dumps(body).encode()
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(data))); self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get("X-Sage-Token") != TOKEN:
            return self._send(401, "pairing token needed\n")
        cls = type(self)
        if self.path.startswith("/info"):
            info = {"running": "app0", "app_sha": "old", "art_sha": "old", "art_ok": True, "art_room": 1 << 20, "app_room": 1 << 20}
            return self._send(200, {**info, **({"confirm": True} if cls.confirm else {})}, "application/json")
        if self.path == "/update/ask":
            cls.polls += 1
            if cls.polls < 3:
                return self._send(200, {"state": "waiting", "left": 30 - cls.polls}, "application/json")
            if cls.answer == "yes":
                return self._send(200, {"state": "yes", "left": 59}, "application/json")
            return self._send(200, {"state": "no", "left": 0, "why": "no three taps on the glass within 30 s"}, "application/json")
        self._send(404, "")

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        cls = type(self)
        if self.headers.get("X-Sage-Token") != TOKEN:
            return self._send(401, "pairing token needed\n")
        if self.path == "/update/ask":
            cls.asked += 1
            return self._send(202, "ok, tap the glass three times within 30 s\n")
        if self.path in ("/update/app", "/update/art"):
            if self.path == "/update/app" and cls.confirm and not (cls.asked and cls.answer == "yes" and cls.polls >= 3):
                return self._send(403, "err not confirmed on the device: ask with POST /update/ask, then tap the glass three times\n")
            cls.got.append((self.path, hashlib.sha256(body).hexdigest()))
            return self._send(200, "ok, restarting\n")
        self._send(404, "")


class OtaTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="ota-test-")
        self.addCleanup(shutil.rmtree, self.dir, True)
        FakeBoard.confirm, FakeBoard.answer, FakeBoard.polls, FakeBoard.asked, FakeBoard.got = True, "yes", 0, 0, []
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeBoard)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addr = f"127.0.0.1:{self.server.server_address[1]}"
        paths = {}
        for name, data in (("config.json", json.dumps({"board_token": TOKEN}).encode()), ("firmware.bin", b"a program"), ("sage.bin", b"drawings")):
            paths[name] = os.path.join(self.dir, name)
            with open(paths[name], "wb") as f:
                f.write(data)
        for name, value in (("CONFIG", paths["config.json"]), ("APP", paths["firmware.bin"]), ("ART", paths["sage.bin"]), ("ROOT", self.dir)):
            p = mock.patch.object(ota, name, value); p.start(); self.addCleanup(p.stop)
        for p in (mock.patch.object(ota, "resolve", lambda host: self.addr), mock.patch.object(ota.time, "sleep", lambda s: None)):
            p.start(); self.addCleanup(p.stop)

    def tearDown(self):
        self.server.shutdown(); self.server.server_close()

    def run_ota(self, *args):
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["ota.py", "--no-build", *args]), contextlib.redirect_stdout(out):
            try:
                ota.main()
                code = None
            except SystemExit as e:
                code = e.code
        return out.getvalue(), code

    def test_the_program_waits_for_the_yes(self):
        out, code = self.run_ota("--app")
        self.assertIsNone(code)
        self.assertIn("Confirm on the device: tap the glass three times (within 30 s).", out)
        self.assertIn("confirmed on the device", out)
        self.assertEqual([p for p, _ in FakeBoard.got], ["/update/app"])
        self.assertEqual(FakeBoard.asked, 1)

    def test_a_no_is_reported_and_nothing_is_sent(self):
        FakeBoard.answer = "no"
        out, code = self.run_ota("--app")
        self.assertEqual(code, "The board refused the new program: no three taps on the glass within 30 s. Nothing was changed.")
        self.assertEqual(FakeBoard.got, [])

    def test_a_refusal_of_the_upload_itself_is_reported(self):
        with mock.patch.object(ota, "confirm", lambda ip, token: None):     # as if it never asked
            out, code = self.run_ota("--app")
        self.assertTrue(code.startswith("The board refused the new program: not confirmed on the device"), code)
        self.assertTrue(code.endswith("Nothing was changed."))

    def test_an_older_board_takes_it_without_asking(self):
        FakeBoard.confirm = False
        out, code = self.run_ota("--app")
        self.assertIsNone(code)
        self.assertEqual(FakeBoard.asked, 0)
        self.assertIn("takes this one without asking", out)

    def test_drawings_need_no_yes(self):
        out, code = self.run_ota("--art")
        self.assertIsNone(code)
        self.assertEqual(FakeBoard.asked, 0)
        self.assertEqual([p for p, _ in FakeBoard.got], ["/update/art"])


if __name__ == "__main__":
    unittest.main()
