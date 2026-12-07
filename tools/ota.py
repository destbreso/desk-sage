"""Update the board over Wi-Fi: its program, Sage's drawings, or both. Sends only what changed.

    ~/.desk-buddy/venv/bin/python tools/ota.py            # build, then send whatever differs
    ~/.desk-buddy/venv/bin/python tools/ota.py --art      # just the drawings (firmware/data/sage.bin)
    ~/.desk-buddy/venv/bin/python tools/ota.py --app      # just the program (builds it first)
    options: --force (send even if unchanged)  --no-build  --host <name or IP>

It asks the board for SHA-256 hashes of what it's running (GET /info), compares them with the
local files, and POSTs the ones that differ; the board checks each upload's hash, shows a progress
bar, and restarts. A new program needs a yes on the glass first: the board shows the question, and
three taps on it within 30 s say yes (POST /update/ask); without them it refuses and nothing changes.
Sage's drawings need no yes. Uses the pairing token and host from ~/.desk-buddy/config.json (written by
tools/wifi_setup.py). A cable is only needed for a new partition layout or recovery: tools/flash.sh.
"""
import argparse, hashlib, json, os, socket, subprocess, sys, time, urllib.error, urllib.request

ASK_WAIT = 30                       # seconds the board waits for the three taps (firmware/src/main.cpp, ASK_MS)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "firmware", ".pio", "build", "buddy", "firmware.bin")
ART = os.path.join(ROOT, "firmware", "data", "sage.bin")
CONFIG = os.path.expanduser("~/.desk-buddy/config.json")


def resolve(host):
    # IPv4 only: a general lookup of a .local name waits 5 s for an IPv6 answer the board never gives
    return socket.getaddrinfo(host, 80, socket.AF_INET, socket.SOCK_STREAM)[0][4][0]


def request(ip, token, path, data=None, headers=None, timeout=10):
    h = {"X-Sage-Token": token, **(headers or {})}
    req = urllib.request.Request(f"http://{ip}{path}", data=data, headers=h, method="POST" if data is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode(errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace")


def info(ip, token, app_len, art_len, timeout=20):
    st, body = request(ip, token, f"/info?app_len={app_len}&art_len={art_len}", timeout=timeout)
    if st == 401:
        sys.exit("The board refused the pairing token: run tools/wifi_setup.py again.")
    if st != 200:
        sys.exit(f"/info failed ({st}): {body.strip()}")
    return json.loads(body)


def wait_back(ip, token, secs=60):
    """After a restart: wait until it answers again (and has rejoined Wi-Fi)."""
    end = time.time() + secs
    time.sleep(3)
    while time.time() < end:
        try:
            return info(ip, token, 0, 0, timeout=3)
        except (OSError, urllib.error.URLError):
            time.sleep(1.5)
    sys.exit("It didn't come back on Wi-Fi within a minute. Check the glass; a cable flash (tools/flash.sh) can recover it.")


def confirm(ip, token):
    """The yes on the glass for a new program: the board shows the question, and three taps on it say yes. Exits with
    the board's reason when it says no."""
    st, body = request(ip, token, "/update/ask", data=b"")
    if st != 202:
        sys.exit(f"The board did not ask for the yes ({st}): {body.strip()}")
    print(f"Confirm on the device: tap the glass three times (within {ASK_WAIT} s).", flush=True)
    said, end = None, time.time() + ASK_WAIT + 15
    while time.time() < end:
        time.sleep(0.5)
        try:
            st, body = request(ip, token, "/update/ask", timeout=5)
        except (OSError, urllib.error.URLError):
            continue
        state = json.loads(body) if st == 200 else {}
        if state.get("state") == "yes":
            print("  confirmed on the device", flush=True)
            return
        if state.get("state") == "no":
            sys.exit(f"The board refused the new program: {state.get('why', 'no reason given')}. Nothing was changed.")
        if state.get("state") != "waiting":
            sys.exit(f"The question went away ({body.strip()}). Nothing was changed.")
        left = state.get("left")
        if left is not None and left % 5 == 0 and left != said:
            said = left
            print(f"  waiting for three taps: {left} s left", flush=True)
    sys.exit("The board never answered the question. Nothing was changed.")


def send(ip, token, kind, path, extra):
    data = open(path, "rb").read()
    mb = len(data) / 1e6
    print(f"sending {kind}: {os.path.relpath(path, ROOT)} ({mb:.1f} MB)...", flush=True)
    t = time.time()
    st, body = request(ip, token, f"/update/{kind}", data=data, timeout=600,
                       headers={"Content-Type": "application/octet-stream", "X-Sage-Size": str(len(data)), **extra})
    if st == 403:
        sys.exit(f"The board refused the {'new program' if kind == 'app' else kind}: {body.strip().removeprefix('err ')}. Nothing was changed.")
    if st != 200:
        sys.exit(f"{kind} update failed ({st}): {body.strip()}")
    print(f"  done in {time.time() - t:.0f} s ({mb * 8 / max(time.time() - t, 0.1):.1f} Mbit/s); it's restarting", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--app", action="store_true", help="only the program")
    ap.add_argument("--art", action="store_true", help="only the drawings")
    ap.add_argument("--force", action="store_true", help="send even if the board already has it")
    ap.add_argument("--no-build", action="store_true", help="don't run pio before sending the program")
    ap.add_argument("--host", help="board address (default: board_host from config.json, else sage.local)")
    a = ap.parse_args()
    want_app, want_art = (a.app or not a.art), (a.art or not a.app)

    cfg = json.load(open(CONFIG)) if os.path.exists(CONFIG) else {}
    token = cfg.get("board_token")
    if not token:
        sys.exit("No pairing token in ~/.desk-buddy/config.json: run tools/wifi_setup.py first (needs the USB cable once).")
    host = a.host or cfg.get("board_host") or "sage.local"

    if want_app and not a.no_build:
        print("building...", flush=True)
        r = subprocess.run(["pio", "run"], cwd=os.path.join(ROOT, "firmware"), capture_output=True, text=True)
        if r.returncode:
            sys.exit(r.stdout[-3000:] + r.stderr[-2000:] + "\nbuild failed")
    for kind, path, want in (("app", APP, want_app), ("art", ART, want_art)):
        if want and not os.path.exists(path):
            sys.exit(f"missing {path}")

    ip = resolve(host)
    app = open(APP, "rb").read() if want_app else b""
    art = open(ART, "rb").read() if want_art else b""
    have = info(ip, token, len(app), len(art), timeout=30)       # hashing ~10 MB of flash takes a moment
    print(f"Board at {ip}: running {have.get('running')}, drawings {'ok' if have.get('art_ok') else 'MISSING/BAD'}")

    todo = []
    if want_art:
        if len(art) > have.get("art_room", 0):
            sys.exit(f"sage.bin is {len(art)} bytes but the art partition holds {have.get('art_room')}")
        if a.force or hashlib.sha256(art).hexdigest() != have.get("art_sha"):
            todo.append(("art", ART, {"X-Sage-Sha256": hashlib.sha256(art).hexdigest()}))
        else:
            print("drawings: already up to date")
    if want_app:
        if len(app) > have.get("app_room", 0):
            sys.exit(f"firmware.bin is {len(app)} bytes but a program slot holds {have.get('app_room')}")
        if a.force or hashlib.sha256(app).hexdigest() != have.get("app_sha"):
            todo.append(("app", APP, {"X-Sage-MD5": hashlib.md5(app).hexdigest()}))
        else:
            print("program: already up to date")

    running = have                                        # what the board said last: after a restart, the one it runs now
    for kind, path, extra in todo:
        if kind == "app":
            if running.get("confirm"):
                confirm(ip, token)
            else:
                print("  (its program is older than the yes on the glass, so it takes this one without asking)", flush=True)
        send(ip, token, kind, path, extra)
        back = running = wait_back(ip, token)
        print(f"  back: running {back.get('running')}, drawings {'ok' if back.get('art_ok') else 'MISSING/BAD'}")
    if todo:
        print("The board is up to date.")


if __name__ == "__main__":
    main()
