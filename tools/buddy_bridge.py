"""Desk Buddy bridge: Claude Code hooks -> Sage on the ESP32 (or on the web emulator).

Claude Code hooks POST their JSON to http://127.0.0.1:47823/hook. The bridge keeps
a little state per session, merges all sessions into one mood, and tells the board
over USB serial only when that mood changes:

  any session waiting on you (permission prompt, question, plan approval) -> alert
  otherwise any session working                                            -> working
  otherwise, something finished that you haven't looked at yet             -> awake
  otherwise                                                                -> idle (night from midnight to 8)
A session finishing always gets a celebration ("done"): 3.5 s if other things are still going
on (then back to alert/working), 8 s if not. Corner extras on the display ("o" command) show
how many sessions are working / waiting on you / finished but not looked at yet.

Sage's mind (class Mind; mind/ in the repository) chooses the acts: a small Node process beside the bridge, told only
the kind of thing that happened (tests failed, a build, a commit, a push, a Stop, a compaction, a hello, a tap, idling,
waiting for you, its battery) and never a command or a prompt. It answers from its table of reactions and the
website's own patience, and the bridge plays its choice with "e <act>" (acts are in the art: nothing goes over Wi-Fi).
The moods stay the bridge's. Without it (no Node, "mind": false in config.json, or it stops or is slow) the bridge
plays the plain events the art holds ("hello", "oops") and leaves the board to choose an act for a tap and a fidget
when idle ("e tap", "e fidget"). The board itself handles escalation (alert -> waiting after 45 s, working ->
longhaul after 10 min), and with no bridge it fidgets and answers taps on its own.

Chat and Cowork have no hooks, so a small helper (tools/appwatch, its own login
item) reads the Claude app's accessibility tree and posts page states to /app.

VS Code itself has a small extension (tools/vscode) that posts to /editor the kind of thing that happened in the
editor (a save, a build or a test ending, a debug session, a commit, a push, its error count), never more.
Its panel and status bar read one stream, GET /events (the state without sessions, folders or names, the kinds of
the mind's recent decisions, the board's readouts while a panel shows them, the replica's lines), and act through
POST /wake, POST /board (an allowlist of the board's commands, answered when the board answers) and the allowlisted
settings at /settings (never a token, the calendar link or a name). GET /art serves the art for the panel's replica.

Two Claude accounts (personal and work) can run side by side, each as its own
copy of the app, the work one with its own data folder (Claude-Work) and Claude Code settings
(~/.claude-work, which has the same hooks and status line). Both feed the same mood, and the usage
colour follows whichever account is closer to a limit. See account_of_config.

Slack (class SlackWatch, with your own read-only user token in config.json): an unread DM from one
of your VIPs is the letter mood until Slack says you've read it (or half an hour passes); any other
DM, or a message that @-mentions you, is noticed and logged, at most once a minute (Sage has no act
for it yet). Channel traffic that doesn't tag you is never looked at, and "needs you" from Claude
always wins.

Sounds play on the Mac's speakers (class Sounds), and which moments make one lives in
~/.desk-buddy/sounds.json ("enabled" is the master switch). Sage's voice is not made yet
(docs/ROADMAP.md, Phase 3), so nothing installs that file and the bridge is silent.

It sends a heartbeat ("h", which also carries the time of day) every 15 s; without it the board
goes its own way after a minute and shows it is not connected. Session state is kept in
~/.desk-buddy/state.json across restarts.

Extras for debugging:  GET /status   POST /cmd  (body: a raw command such as "s done")   POST /nap (asleep now, until
                       a touch or a move wakes it, or something needs you)
                       GET /play     POST /play (body: an act the art holds, played as the mind's acts are;
                       "tap" or "fidget", for the board to choose one; or a clip: a file in ~/.desk-buddy/clips
                       made by tools/export_frames.py --clip, sent to the board over Wi-Fi first)
                       GET /sound    POST /sound (body: on | off | toggle | play <moment>)
The board's clock goes through POST /cmd too: "C" goes from Sage to the clock or back (as a twist of the cube does, a
quarter out and back), "C on" or "C off" says which, "C a", "C b" or "C c" sets its look, and "C idle <minutes>" how long
Sage idles before the clock comes on by itself (0 for never), both kept by the board. The board says "twist <degrees>"
and "clock on" or "clock off" when it is twisted, "clock idle" when it comes on by itself and "clock off" when something
brings Sage back, and "taps 3" when the glass was tapped three times running (the clock's way on from the device); the
bridge only logs them for now.
Install as a login item with tools/install_bridge.sh.

Without a board: python3 tools/buddy_bridge.py --emulator (or "emulator": true in config.json) drives the
web emulator instead (emulator/, see its README): the bridge serves the page at /emulator/ and talks to it
in the board's own line protocol. Everything else behaves as with a board.
"""
import base64, glob, hashlib, http.server, json, logging, logging.handlers, math, os, queue, random, re, select, shutil, socket, struct, subprocess, sys, threading, time
from urllib.parse import parse_qs, urlparse
try:
    import serial
except ImportError:                     # the emulator link needs only the standard library; a board needs pyserial
    serial = None

HTTP_PORT = 47823
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EMULATOR_DIR = os.path.join(ROOT, "emulator")        # the emulator's page, served from a checkout of the repository
HARDWARE_FILES = {"model.js"}                         # what the emulator's Realistic mode takes from hardware/: the device's model
FONT_FILES = {"GeistMono-Variable.woff2"}             # the emulator's font, from fonts/ (OFL)
# three.js for the emulator's Realistic mode, kept in emulator/vendor/three (0.160.0, MIT): the files its import map names
VENDOR_FILES = {"vendor/three/three.module.js", "vendor/three/addons/controls/OrbitControls.js",
                "vendor/three/addons/environments/RoomEnvironment.js", "vendor/three/addons/utils/BufferGeometryUtils.js"}
HOME = os.environ.get("DESKBUDDY_HOME") or os.path.expanduser("~/.desk-buddy")   # tests point this elsewhere
NIGHT_START, NIGHT_END = 0, 8           # local hours: night (deep sleep under the blanket) is midnight to 8am
NIGHT_SETTLE = 5 * 60                   # after it was last up to something (or you were), regular sleep this long first


def night_hour(h):
    """Is local hour h in the night window? (Works whether or not the window wraps past midnight.)"""
    return NIGHT_START <= h < NIGHT_END if NIGHT_START < NIGHT_END else (h >= NIGHT_START or h < NIGHT_END)
DONE_SECS = 8                           # celebration when nothing else is going on
CELEBRATE_SECS = 3.5                    # quick celebration when other things are still going on
UNSEEN_SECS = 15 * 60                   # "check me" sparkle lasts until you reply, or this long
HELLO_AFTER = 2 * 3600                  # say hello if nothing happened for this long
# Give up on a state with no news. Pressing Esc fires no hook at all, so an interrupted
# session would otherwise look busy forever; a working session normally sends tool events
# every few seconds, so 8 quiet minutes means it's almost certainly stopped.
STALE = {"working": 8 * 60, "alert": 15 * 60}
NEEDS_YOU = {"permission_prompt", "elicitation_dialog", "elicitation_url_dialog", "agent_needs_input"}
FORGET = 6 * 3600                       # drop sessions silent for this long
OOPS_GAP = 20                           # at most one oops per this many seconds
DEFAULT_COLOUR = "FF7A45"               # Tangerine
TAP_SNOOZE = 120                        # tapping "needs you" holds off the nagging this long
# Names POST /play takes besides the art's acts: the board chooses one of its own (firmware/src/main.cpp, pickAct).
# A tap asked for this way has none of a tap's meaning: nothing is snoozed and its patience is not touched.
BOARD_PICKS = ("tap", "fidget")
# Usage gauge: the body colour warms from Tangerine to red as the busier of your 5-hour / weekly
# Claude limits fills up (fed by the Claude Code status line, see tools/statusline.sh).
USAGE_STOPS = [(0.0, "FF7A45"), (0.5, "FF7A45"), (0.8, "FF4B2B"), (0.97, "C8102E"), (1.0, "8F7C78")]
# Meetings (read from ~/.desk-buddy/meetings.json, written by a calendar source): colour slides
# to MEETING_COLOUR over the 10 minutes before a meeting, the meeting mood plays when it starts,
# and the colour stays for the first few minutes.
MEETING_COLOUR = "3D8BFF"               # electric blue (reached via pink and purple, see meeting_blend)
MEETING_LEAD = 10 * 60
MEETING_ALERT_SECS = 45
MEETING_HOLD = 5 * 60
MEETINGS_FILE = os.path.join(HOME, "meetings.json")
CONFIG_FILE = os.path.join(HOME, "config.json")    # {"calendar_ics": "<private iCal link>", "my_email": "..."}
CALENDAR_EVERY = 5 * 60
# Sounds: see class Sounds. At night (NIGHT_START..NIGHT_END) it only makes noise if you've been
# active in the last NIGHT_AWAKE seconds, so a background job finishing at 2am stays silent.
SOUNDS_FILE = os.path.join(HOME, "sounds.json")
SOUNDS_DIR = os.path.join(HOME, "sounds")
SOUND_GAP = 2.0                         # at least this long between any two sounds...
SOUND_REPEAT = 5.0                      # ...and between two of the same moment
URGENT_SOUNDS = {"needs_you"}           # may cut in on the general gap
STILL_WAITING_AFTER = 45                # matches the board's alert -> waiting escalation
LONG_JOB_AFTER = 10 * 60                # matches the board's working -> longhaul
NIGHT_AWAKE = 15 * 60
FIDGET_EVERY = (5 * 60, 15 * 60)
# Heartbeat: "h <seconds since local midnight>" every HEARTBEAT_EVERY. If the board hears nothing
# for a minute (bridge crashed, Mac asleep, USB power only) it goes its own way: idle and fidgeting,
# asleep at night, with a little unplugged-cable mark. The heartbeat also tells it the time.
HEARTBEAT_EVERY = 15
NET_PORT = 4210                                    # the board's command port on Wi-Fi (tools/wifi_setup.py)
STATE_FILE = os.path.join(HOME, "state.json")     # sessions etc. survive a bridge restart
CLIPS_DIR = os.path.join(HOME, "clips")           # extra animations sent to the board over Wi-Fi when asked for (<name>.clip)
IDLE_EVERY = (50, 70)                   # while idle, Sage does one thing about this often (the mind's idle signal)
BUSY_EVERY = (60, 120)                  # while a session works, one thing about this often (the mind's busy signal),
BUSY_AWAY_EVERY = (150, 300)            # and this often with you away, so a long session never holds one pose
AWAY_SLEEP = 30 * 60                    # with nothing going on and you gone this long, it sleeps by day too
COMMANDS = [                            # a Bash command Claude ran: (pattern, what it is if it worked, if it failed)
    # first: a commit's message may name anything (a test, a build, a deploy)
    (r"\bgit commit\b", "commit", None),
    (r"\b(pytest|unittest|jest|vitest|mocha|rspec|phpunit|go test|cargo test|swift test|ctest|(npm|pnpm|yarn|bun)( run)? test|make (test|check))\b", "tests", "tests"),
    (r"\bgit push\b", "push", None),
    (r"\bgit (merge|rebase|pull|cherry-pick)\b", None, "conflict"),
    (r"\bgit (revert|reset|restore)\b", "rollback", None),
    (r"\b(eslint|ruff|flake8|pylint|clippy|rubocop|shellcheck|prettier|(npm|pnpm|yarn|bun) run lint)\b", "lint", None),
    (r"\b(deploy|kubectl apply|terraform apply|ota\.py)\b", "deploy", None),
    (r"\b((npm|pnpm|yarn|bun) run build|cargo build|go build|pio run|xcodebuild|docker build|tsc)\b", "build", "build"),
]
# What kind of work a tool call is, for Sage to show while a session works (design/sheets/28-real-work.png): by the
# tool's name, and a Bash command by its first program, read here and never sent (mind/README.md, the work signal).
WORK_TOOLS = {"Read": "read", "NotebookRead": "read", "Grep": "search", "Glob": "search", "WebSearch": "search", "WebFetch": "search",
              "ToolSearch": "search", "Edit": "write", "MultiEdit": "write", "Write": "write", "NotebookEdit": "write",
              "Agent": "delegate", "Task": "delegate"}
READ_PROGRAMS = {"cat", "head", "tail", "less", "more", "wc", "ls", "nl", "file", "stat", "tree", "du", "pwd", "which",
                 "readlink", "realpath", "jq", "diff", "cmp", "xxd", "od", "strings"}
SEARCH_PROGRAMS = {"grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd", "locate", "mdfind", "curl", "wget"}
WRITE_PROGRAMS = {"cp", "mv", "mkdir", "touch", "tee", "rm", "rmdir", "ln", "chmod", "patch"}
WRAPPERS = {"nice", "time", "command", "exec", "sudo", "env", "nohup"}
WORK_WINDOW = 10                        # the kind of the moment: what most tool calls of the last 10 s were
THINK_AFTER = 15                        # no call started or running this long while a session works: thinking
WORK_EVERY = 1                          # while a session works and you're around, the mind is told the kind this often
RUNNING_AT_MOST = 30 * 60               # a call never answered (interrupted) stops counting as running after this
# What VS Code tells (tools/vscode, POST /editor): a kind of this list, and besides it only `ok`, a count and the
# window's random token; anything else is refused, so nothing else can come in.
EDITOR_KINDS = {"save", "build_start", "test_start", "task_start", "build", "test", "task", "command",
                "debug_start", "debug_end", "commit", "push", "problems"}
EDITOR_LONGEST = 512                    # bytes: a message is a few dozen
BODY_LONGEST = 256 * 1024               # bytes any request may carry (an app watcher snapshot is a few KB); refused unread above
# The panel in VS Code (tools/vscode): one stream for its state, the mind's decisions, the board's readouts and the
# lines a replica of the board needs; board commands it may send, each with the start of the answer the board gives;
# and the settings it may change, never a token, the calendar's link or a name.
LISTENERS = 8                           # streams at once (a VS Code window each); the oldest goes when another comes
DECISIONS = 20                          # the mind's recent decisions kept for the panel (kinds and acts only)
READOUTS = ("fd ", "turn ", "jolt ")    # the board's readout lines (D 1, M 1): streamed, and kept out of bridge.log then
BOARD_COMMANDS = [                      # (pattern, the start of the board's answer to it)
    (r"C (on|off|a|b|c)|C idle (\d|[1-9]\d|1\d\d|2[0-3]\d|240)", "ok clock="),
    (r"M [01]", "ok turnlog="), (r"D [01]", "ok framelog="), (r"T (0\.\d\d?|[1-3](\.\d\d?)?)", "ok threshold="),
    (r"\?", "ok mode="), (r"W", "ok wifi="),
]
BOARD_WAIT = 2.5                        # seconds a board command waits for the board's answer
INBOX = 2000                            # the board's lines waiting to be acted on, at most (about 80 s of frame times)
WRITE_TIMEOUT = 1.0                     # seconds a line to the board may take to write before the write fails
# the board's own first values for the clock, as firmware/src/main.cpp starts them: shown by the panel as placeholders
# until the board says its own (it has no question for them, only commands that change them)
BOARD_FIRST = {"clock_look": "c", "clock_idle": 3}
SETTINGS = {                            # the panel's settings: config.json's key, and what a value must be
    "clock_look": lambda v: v in ("a", "b", "c"),
    "clock_idle": lambda v: type(v) is int and 0 <= v <= 240,
    "tap_g": lambda v: type(v) in (int, float) and 0.06 <= v <= 3.99,
    "mind": lambda v: type(v) is bool,
    "slack_vip_minutes": lambda v: type(v) is int and 1 <= v <= 24 * 60,
}
# Sage's mind (mind/, a Node process; see class Mind): it chooses the acts, the bridge keeps the moods. The contract
# between the two is mind/README.md: its protocol, and the signals the bridge sends (these, and no others).
MIND_SCRIPT = os.path.join(ROOT, "mind", "sage-mind.mjs")
MIND_PROTOCOL = 1
MIND_SIGNALS = ("tests", "build", "commit", "push", "deploy", "conflict", "rollback", "lint", "big_diff", "done", "compact", "hello",
                "oops", "waiting", "idle", "busy", "work", "save", "debug", "problems", "usage", "tap", "shake", "moved", "spun")
MIND_ANSWER = 0.3                       # seconds it has to answer before the bridge goes on without it
MIND_RETRY = (2, 300)                   # once it stops: the first wait before starting it again, and the longest
MIND_BACKLOG = 64                       # messages written to the mind and not yet read by it, at most
WAIT_ASK = 30                           # while you're kept waiting, it is told so this often (it keeps its own cooldown)
# Slack, polled with your user token (see class SlackWatch). config.json: "slack_token" (xoxp-..., never
# logged), "slack_vips" (names as Slack shows them), optional "slack_vip_minutes" (how long a letter lasts).
SLACK_EVERY = 20                        # seconds between polls
SLACK_VIP_HOLD = 30 * 60                # a VIP's letter goes away by itself after this, read or not
MESSAGE_GAP = 60                        # at most one message noticed a minute, however many land
MESSAGE_FRESH = 10 * 60                 # older messages (the bridge was down, the Mac asleep) are not noticed

# Everything here is the owner's alone: the folder 0700, every file 0600 (config.json holds tokens, the log and
# state.json what you work on). tools/install_bridge.sh makes what is already there so too.
os.makedirs(HOME, mode=0o700, exist_ok=True)


def write_private(path, text):
    """Write a file of the runtime folder whole (a temporary copy renamed over it), readable by its owner only."""
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(fd, 0o600)                                  # (O_CREAT's mode applies only to a file it creates)
    with os.fdopen(fd, "w") as f:
        f.write(text)
    os.replace(tmp, path)


class PrivateLog(logging.handlers.RotatingFileHandler):
    """The bridge's log, readable by its owner only, and each file rotation starts."""
    def _open(self):
        fd = os.open(self.baseFilename, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        os.fchmod(fd, 0o600)
        return os.fdopen(fd, "a", encoding=self.encoding, errors=self.errors)


log = logging.getLogger("bridge")
log.setLevel(logging.INFO)
_h = PrivateLog(os.path.join(HOME, "bridge.log"), maxBytes=500_000, backupCount=2)
_h.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
log.addHandler(_h)
if sys.stderr.isatty():          # under launchd stderr is bridge.out, which only needs crashes
    log.addHandler(logging.StreamHandler())


def number(x):
    """x as a finite float when it is a JSON number (never a bool or a string), else None. What comes in over HTTP or
    back from state.json is checked with it before any arithmetic: one string where a number belongs once stopped every
    tick, the heartbeat with it, and state.json carried it across restarts."""
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        return None
    x = float(x)
    return x if math.isfinite(x) else None


SESSION_STATES = ("idle", "working", "alert", "done")


def saved_session(v):
    """A session read back from state.json with only the keys the bridge keeps, each of its type; None if it is not one."""
    if not isinstance(v, dict) or v.get("state") not in SESSION_STATES or number(v.get("t")) is None:
        return None
    s = {"state": v["state"], "t": number(v["t"]), "cwd": v["cwd"] if isinstance(v.get("cwd"), str) else ""}
    for k in ("unseen", "snooze", "stale"):
        if number(v.get(k)) is not None:
            s[k] = number(v[k])
    if isinstance(v.get("account"), str):
        s["account"] = v["account"]
    if v.get("nagged") is True:
        s["nagged"] = True
    return s


def saved_usage(w):
    """A usage reading read back from state.json, or None if it is not one."""
    if not isinstance(w, dict) or number(w.get("pct")) is None or number(w.get("t")) is None:
        return None
    if w.get("resets") is not None and number(w.get("resets")) is None:
        return None
    return {"pct": number(w["pct"]), "resets": number(w.get("resets")), "t": number(w["t"]),
            **({"source": w["source"]} if isinstance(w.get("source"), str) else {})}


def command_kind(cmd, worked, payload):
    """What a Bash command Claude just ran was (tests, a commit, a push, a build...), if it is one Sage reacts to. Only
    this goes on to Sage's mind, never the command."""
    if re.search(r"\b(pip3?|brew|npm|pnpm|yarn|bun|cargo|apt(-get)?) (install|add|i)\b", cmd):
        return None
    if worked and re.search(r"\bgit (diff|show)\b", cmd) and len(json.dumps(payload.get("tool_response") or "")) > 20000:
        return "big_diff"
    for pattern, good, bad in COMMANDS:
        if re.search(pattern, cmd):
            kind = good if worked else bad
            return None if kind == "conflict" and "conflict" not in json.dumps(payload).lower() else kind
    return None


def bash_work(cmd):
    """What a Bash command Claude is about to run does, for Sage to show: "read", "search", "write" or "run", by its first
    program (past any cd and wrappers such as nice). Commands it reacts to when they finish (tests, a build, a commit, a
    push...) are running. Only the kind goes on to Sage's mind, never the command."""
    if any(re.search(pattern, cmd) for pattern, _, _ in COMMANDS):
        return "run"
    for seg in re.split(r"&&|\|\||;|\n", cmd):
        words = seg.split()
        while words and (words[0] in WRAPPERS or re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=\S*", words[0])):
            wrapper = words.pop(0)
            if wrapper == "nice" and words[:1] == ["-n"]:
                words = words[2:]
            while words and words[0].startswith("-") and wrapper in ("nice", "env", "sudo"):
                words.pop(0)
        if words and words[0] != "cd":
            break
    else:
        return "run"
    prog, sub = words[0].rsplit("/", 1)[-1], (words[1:2] or [""])[0]
    if prog == "sed":
        return "write" if re.search(r"\s(-[a-zA-Z]*i|--in-place)", seg) else "read"
    if prog == "git":
        return "search" if sub in ("grep", "ls-files", "log") else "read" if sub in ("show", "diff", "status", "blame") else "run"
    if prog in WRITE_PROGRAMS or (prog in ("cat", "echo", "printf") and re.search(r"(?<![0-9&>])>{1,2}\s*(?!&|/dev/null)\S", seg)):
        return "write"
    return "read" if prog in READ_PROGRAMS else "search" if prog in SEARCH_PROGRAMS else "run"


def work_kind(p):
    """The kind of work a tool call is (WORK_TOOLS, a Bash command by bash_work()), or None for one Sage shows nothing of."""
    name = p.get("tool_name") or ""
    if name == "Bash":
        return bash_work((p.get("tool_input") or {}).get("command") or "")
    return WORK_TOOLS.get(name)


def editor_message(p):
    """A message from the VS Code extension as the bridge takes it, and why not when it is refused: a kind of
    EDITOR_KINDS, `ok` true or false, `count` a whole number, `window` a short random token, and no other key."""
    if not isinstance(p, dict) or not set(p) <= {"kind", "ok", "count", "window"}:
        return None, "only kind, ok, count and window"
    if p.get("kind") not in EDITOR_KINDS:
        return None, "not a kind the bridge knows"
    if "ok" in p and not isinstance(p["ok"], bool):
        return None, "ok is true or false"
    if "count" in p and (type(p["count"]) is not int or not 0 <= p["count"] <= 1_000_000):
        return None, "count is a whole number"
    if "window" in p and not (isinstance(p["window"], str) and re.fullmatch(r"[a-z0-9]{1,16}", p["window"])):
        return None, "window is a short token"
    return p, ""


def art_lengths(path):
    """act -> seconds, for every act (event sequence) of an art file, read as art_acts() reads its names; {} when the
    file cannot be read as one."""
    try:
        with open(path, "rb") as f:
            d = f.read()
        if d[:4] not in (b"SAGE", b"LUMP") or not 3 <= struct.unpack_from("<H", d, 4)[0] <= 8:
            return {}
        fps = d[9] or 24
        p = 11 if d[4] >= 8 else 10
        for _ in range(d[8]):
            p += 2 + d[p + 1]
        if d[4] >= 5:
            n, = struct.unpack_from("<H", d, p); p += 2
        else:
            n = d[p]; p += 1
        out = {}
        for _ in range(n):
            kind, size = d[p], d[p + 3]
            name = d[p + 4:p + 4 + size].decode("latin-1")
            ticks, = struct.unpack_from("<H", d, p + 4 + size)
            p += 6 + size + 2 * ticks
            if kind == 2:
                out[name] = ticks / fps
        return out
    except (OSError, TypeError, IndexError, struct.error):
        return {}


def art_acts(path):
    """The names of the acts (event sequences) in an art file, read from its header as the board reads it
    (tools/export_frames.py documents the layout); None when the file cannot be read as one."""
    try:
        with open(path, "rb") as f:
            d = f.read()
        if d[:4] not in (b"SAGE", b"LUMP") or not 3 <= struct.unpack_from("<H", d, 4)[0] <= 8:
            return None
        p = 11 if d[4] >= 8 else 10                    # version 8: a byte of flags
        for _ in range(d[8]):                          # moods: u8 base, u8 length, the name
            p += 2 + d[p + 1]
        if d[4] >= 5:
            n, = struct.unpack_from("<H", d, p); p += 2
        else:
            n = d[p]; p += 1
        acts = []
        for _ in range(n):                             # u8 kind, from, to, u8 length, the name, u16 ticks, a u16 a tick
            kind, size = d[p], d[p + 3]
            name = d[p + 4:p + 4 + size].decode("latin-1")
            ticks, = struct.unpack_from("<H", d, p + 4 + size)
            p += 6 + size + 2 * ticks
            if kind == 2:
                acts.append(name)
        return acts
    except (OSError, TypeError, IndexError, struct.error):
        return None


def clip_names():
    return sorted(f[:-5] for f in (os.listdir(CLIPS_DIR) if os.path.isdir(CLIPS_DIR) else []) if re.fullmatch(r"[a-z0-9_]{1,40}\.clip", f))


def read_config():
    try:
        with open(CONFIG_FILE) as f:
            return json.load(f)
    except Exception:
        return {}


def read_config_whole():
    """config.json to write back: {} when there is none yet, None when it is there but can't be read as an object
    (written over then, its tokens would be lost)."""
    if not os.path.exists(CONFIG_FILE):
        return {}
    try:
        with open(CONFIG_FILE) as f:
            cfg = json.load(f)
        return cfg if isinstance(cfg, dict) else None
    except (OSError, ValueError):
        return None


class Emulator:
    """The board in a web page (emulator/), a third link beside USB and Wi-Fi. The page is served by the
    bridge's own HTTP server; it gets the board's line protocol as Server-Sent Events (GET /emulator/events),
    answers as the board does by POST (/emulator/board), and takes a clip as the board's POST /clip would
    (post_clip). As on the board's TCP port, the newest connection wins: an older page is told it was replaced."""

    WAIT_FOR_PAGE = 30                 # Device waits this long for a page before trying again

    def __init__(self, art=None):
        self.art = art                                  # the .bin the page plays (GET /emulator/art.bin)
        self.cond = threading.Condition()
        self.page, self.queue, self.inbox, self.pages = 0, None, b"", 0
        self.clips, self.clip_n = {}, 0                 # clip id -> [Event, the page's answer]

    def attach(self):
        """A page opened the event stream: it is the board now."""
        q = queue.Queue()
        with self.cond:
            if self.queue:
                self.queue.put(None)                    # the older page: replaced
            self.pages += 1
            self.page, self.queue, self.inbox = self.pages, q, b""
            self.cond.notify_all()
            return self.pages, q

    def detach(self, page):
        with self.cond:
            if self.page == page:
                self.page, self.queue = 0, None
                self.cond.notify_all()

    def heard(self, page, data):
        """What the page's board said (lines), as if read from the serial port."""
        with self.cond:
            if page != self.page:
                return False
            self.inbox += data
            self.cond.notify_all()
            return True

    def link(self, wait=None):
        """The serial-port-shaped link to the page now connected, waiting a while for one."""
        with self.cond:
            if not self.cond.wait_for(lambda: self.page, self.WAIT_FOR_PAGE if wait is None else wait):
                raise OSError("no emulator page open")
            return _EmulatorLink(self, self.page)

    def post_clip(self, name, data, tap):
        """Hand the page a clip as the board's POST /clip takes one; raises with the board's "err ..." if refused."""
        with self.cond:
            if not self.queue:
                raise OSError("no emulator page open")
            self.clip_n += 1
            cid, done = self.clip_n, [threading.Event(), None]
            self.clips[cid] = done
            self.queue.put(("clip", json.dumps({"id": cid, "name": name, "tap": bool(tap), "data": base64.b64encode(data).decode()})))
        try:
            if not done[0].wait(20):
                raise TimeoutError("the emulator page did not answer")
        finally:
            with self.cond:
                self.clips.pop(cid, None)
        if (done[1] or "").strip() != "ok":
            raise OSError((done[1] or "").strip() or "the emulator page refused the clip")

    def clip_answer(self, page, cid, text):
        with self.cond:
            done = self.clips.get(cid) if page == self.page else None
        if done:
            done[1] = text
            done[0].set()
        return bool(done)


class _EmulatorLink:
    """What Device reads and writes when the board is the emulator's page: shaped like a serial port."""

    def __init__(self, hub, page):
        self.hub, self.page = hub, page

    def read(self, n):
        h = self.hub
        with h.cond:
            if h.page == self.page and not h.inbox:
                h.cond.wait(0.3)                        # a serial read's timeout
            if h.page != self.page:
                raise OSError("the emulator page closed or was replaced")
            data, h.inbox = h.inbox[:n], h.inbox[n:]
            return data

    def write(self, data):
        with self.hub.cond:
            if self.hub.page != self.page:
                raise OSError("the emulator page closed or was replaced")
            q = self.hub.queue
        for line in data.decode(errors="replace").splitlines():
            q.put(("line", line))

    def flush(self):
        pass

    def close(self):
        pass


class Device:
    """Owns the link to the board: USB serial when it's plugged in, otherwise Wi-Fi (TCP to
    sage.local:4210, set up with tools/wifi_setup.py, which stores "board_token" in config.json).
    Reconnects when the board is unplugged, reboots or drops off the network, and moves back to
    USB as soon as a cable appears."""

    USB_CHECK = 5                      # while on Wi-Fi, look for a USB cable this often (seconds)
    emulator = None                    # an Emulator: the page is the only board

    def __init__(self, on_ready, on_line=None, emulator=None):
        self.ser, self.lock, self.on_ready, self.on_line = None, threading.Lock(), on_ready, on_line
        self.on_sent = None            # each line sent to the board, for a replica of it (Buddy.sent_line)
        self.streaming = lambda: False # readout lines go to a stream rather than bridge.log while this is true
        self.emulator = emulator
        self.link, self._last_err = None, {}
        # what the board says is read in one thread and acted on in another, in order: a slow reaction (the mind's
        # answer, a write, a stalled machine) never holds up reading the next line
        self.inbox, self.behind = queue.Queue(maxsize=INBOX), False
        threading.Thread(target=self._run, daemon=True).start()
        threading.Thread(target=self._act, daemon=True).start()

    @property
    def connected(self):
        return self.ser is not None

    @staticmethod
    def usb_ports():
        return sorted(glob.glob("/dev/cu.usbmodem*"))

    def _targets(self):
        if self.emulator:
            return ["emulator://"]
        if os.environ.get("DESKBUDDY_PORT"):
            return [os.environ["DESKBUDDY_PORT"]]
        cfg = read_config()
        net = [f"socket://{cfg.get('board_host') or 'sage.local'}:{NET_PORT}"] if cfg.get("board_token") else []
        return self.usb_ports() + net

    def _fail(self, p, e):
        msg = str(e)
        if self._last_err.get(p) != msg:   # a missing board is retried every few seconds: say it once
            self._last_err[p] = msg
            log.info("can't open %s: %s", p, msg)

    def _open(self):
        for p in self._targets():
            try:
                if p == "emulator://":
                    s = self.emulator.link()
                    self.link = "emulator"
                elif p.startswith("socket://"):
                    import socket as so
                    # look up sage.local as IPv4 only: a general lookup waits 5 s for an IPv6
                    # answer the board never gives
                    host, port = p[len("socket://"):].rsplit(":", 1)
                    ip = so.getaddrinfo(host, int(port), so.AF_INET, so.SOCK_STREAM)[0][4][0]
                    s = serial.serial_for_url(f"socket://{ip}:{port}", timeout=0.3, write_timeout=WRITE_TIMEOUT)
                    sock = getattr(s, "_socket", None)
                    if sock:                   # notice a board that vanished from the network
                        sock.setsockopt(so.SOL_SOCKET, so.SO_KEEPALIVE, 1)
                        for opt, v in (("TCP_KEEPALIVE", 10), ("TCP_KEEPIDLE", 10), ("TCP_KEEPINTVL", 5), ("TCP_KEEPCNT", 3)):
                            if hasattr(so, opt):
                                try: sock.setsockopt(so.IPPROTO_TCP, getattr(so, opt), v)
                                except OSError: pass
                    s.write(f"k {read_config().get('board_token', '')}\n".encode())
                    self.link = "wifi"
                else:
                    s = serial.Serial(); s.port, s.baudrate, s.timeout, s.write_timeout = p, 115200, 0.3, WRITE_TIMEOUT
                    s.dtr = False; s.rts = False      # don't reset the board when opening
                    s.open()
                    self.link = "usb"
                self._last_err.pop(p, None)
                log.info("connected to %s", p)
                return s
            except Exception as e:
                self._fail(p, e)
        return None

    def _drop(self, why):
        log.info("%s", why)
        with self.lock:
            try: self.ser.close()
            except Exception: pass
            self.ser, self.link = None, None

    def _run(self):
        buf, usb_checked = b"", 0.0
        while True:
            if not self.ser:
                buf = b""
                self.ser = self._open()
                if not self.ser:
                    time.sleep(3); continue
                time.sleep(0.3); self._later(self.on_ready)
            if self.link == "wifi" and time.time() - usb_checked > self.USB_CHECK:
                usb_checked = time.time()
                if self.usb_ports() and not os.environ.get("DESKBUDDY_PORT"):
                    self._drop("USB cable found: switching from Wi-Fi"); continue
            try:
                buf += self.ser.read(256)
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    text = line.decode(errors="replace").strip()
                    if text and not (text.startswith(READOUTS) and self.streaming()):
                        log.info("board: %s", text)
                    # board rebooted, or it had given up on us (no heartbeat) and gone its own way
                    if "sage ready" in text or text == "resync":
                        self._later(self.on_ready)
                    elif (text == "tap" or text.startswith(("shake", "moved ", "spun ", "clip gone ", "clock ", "ok ") + READOUTS)) and self.on_line:
                        self._later(self.on_line, text)
                    elif text == "err pairing":
                        log.info("the board refused our pairing token: run tools/wifi_setup.py again")
            except Exception as e:
                self._drop(f"{self.link or 'link'} lost: {e}")

    def _later(self, fn, *a):
        """Hand a reaction to the thread that acts on the board's lines; never waits."""
        try:
            self.inbox.put_nowait((fn, a))
            self.behind = False
        except queue.Full:                  # stuck far behind: drop rather than stop reading, and say so once
            if not self.behind:
                self.behind = True
                log.info("the bridge is behind the board: its lines are read but not acted on until it catches up")

    def _act(self):
        while True:
            fn, a = self.inbox.get()
            self._call(fn, *a)

    @staticmethod
    def _call(fn, *a):
        """Run a bridge callback; a bug in one must not take down the thread that runs it."""
        try: fn(*a)
        except Exception: log.exception("serial callback failed")

    def send(self, cmd, quiet=False):
        with self.lock:
            if not self.ser:
                return False
            try:
                # bounded by WRITE_TIMEOUT; no flush: pyserial writes straight to the port, and a flush (tcdrain) only
                # waits for the bytes to go out, with no bound at all if a USB serial driver wedges
                self.ser.write((cmd + "\n").encode())
                if not quiet: log.info("-> %s", cmd)
            except Exception as e:
                log.info("write failed: %s", e); return False
        if self.on_sent:
            self._call(self.on_sent, cmd)
        return True


def node_path(configured=None):
    """Node for Sage's mind: config.json "node", else the PATH, else where Homebrew and nvm put it (a login item's
    PATH has none of them)."""
    if configured:
        return configured if os.access(configured, os.X_OK) else None
    nvm = sorted(glob.glob(os.path.expanduser("~/.nvm/versions/node/v*/bin/node")),
                 key=lambda p: [int(x) for x in re.findall(r"\d+", p.split("/versions/node/")[1])], reverse=True)
    return shutil.which("node") or next((p for p in ["/opt/homebrew/bin/node", "/usr/local/bin/node", *nvm] if os.access(p, os.X_OK)), None)


class Mind:
    """Sage's mind (mind/sage-mind.mjs), a Node process beside the bridge. Told what happened (a signal, and only the
    context a reaction needs: never a command or a prompt), it answers with the act Sage plays, from its table of
    reactions and the website's own patience; one line of JSON each way, the contract in mind/README.md.
    If Node or the mind is missing, too slow or stops, ask() returns None and the bridge does what it did before the
    mind. Each trouble is logged once, and a stopped mind is started again, waiting longer each time.
    Nothing here waits longer than `answer` on the caller's thread: what it is told is written by a thread of its own
    (a mind that stops reading fills a pipe, and that write would wait for ever), and a stopped one is reaped in another."""

    def __init__(self, art=None, script=MIND_SCRIPT, node=None, answer=MIND_ANSWER, start=True):
        self.art, self.script, self.node, self.answer = art, script, node, answer
        self.lock = threading.Lock()
        self.proc, self.out, self.ready, self.acts, self.n, self.pending = None, None, False, 0, 0, {}
        self.retry_at, self.wait, self.slow = 0.0, MIND_RETRY[0], 0
        self.said, self.error = None, ""                   # the trouble last logged (each is said once), its stderr
        if start:
            self.start()

    def _trouble(self, what):
        if what != self.said:
            self.said = what
            log.info("mind: %s: carrying on without it", what)

    def _later(self):
        self.retry_at = time.time() + self.wait
        self.wait = min(self.wait * 2, MIND_RETRY[1])

    def start(self):
        node = node_path(self.node)
        if not node or not os.path.exists(self.script):
            self._trouble("no node to run it" if not node else f"{self.script} is missing")
            return self._later()
        try:
            # its own session, so a Ctrl+C in the bridge's terminal reaches only the bridge, which stops it on purpose;
            # if the bridge dies instead, the mind ends with its closed stdin
            proc = subprocess.Popen([node, self.script], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    text=True, bufsize=1, start_new_session=True)
        except OSError as e:
            self._trouble(f"can't start it ({e})")
            return self._later()
        out = queue.Queue(maxsize=MIND_BACKLOG)
        with self.lock:
            self.proc, self.out, self.ready, self.acts, self.slow, self.error = proc, out, False, 0, 0, ""
        threading.Thread(target=self._read, args=(proc,), daemon=True).start()
        threading.Thread(target=self._errors, args=(proc,), daemon=True).start()
        threading.Thread(target=self._write, args=(proc, out), daemon=True).start()
        self._send(proc, {"id": 0, "signal": "art", "protocol": MIND_PROTOCOL, **({"path": self.art} if self.art else {"acts": []})})

    def keep_alive(self):
        """Start it again once its wait is over, if it stopped."""
        if self.proc is None and time.time() >= self.retry_at:
            self.start()

    def stop(self):
        with self.lock:
            proc, out, self.proc, self.out, self.ready = self.proc, self.out, None, None, False
        self._close(out)
        if proc:
            proc.kill()
            threading.Thread(target=self._reap, args=(proc,), daemon=True).start()

    @staticmethod
    def _close(out):
        if out:
            try: out.put_nowait(None)                 # its writer ends
            except queue.Full: pass                   # (or ends when its write fails, the mind gone)

    @staticmethod
    def _reap(proc):
        proc.wait()
        try: proc.stdin.close()
        except Exception: pass

    def _send(self, proc, msg):
        """Hand a message to the mind's writer; never waits. False when it stopped or has not read the last
        MIND_BACKLOG messages."""
        with self.lock:
            out = self.out if self.proc is proc else None
        if out is None:
            return False
        try:
            out.put_nowait(json.dumps(msg) + "\n")
            return True
        except queue.Full:
            return False

    def _write(self, proc, out):
        while True:
            line = out.get()
            if line is None:
                return
            try:
                proc.stdin.write(line); proc.stdin.flush()
            except (OSError, ValueError):
                return                                # it stopped: _read says so

    def _errors(self, proc):
        for line in proc.stderr:                      # only its own failures: it is never told anything of yours
            if re.match(r"\s*\w*Error\b", line):
                self.error = line.strip()[:200]
        proc.stderr.close()

    def _read(self, proc):
        for line in proc.stdout:
            try:
                a = json.loads(line)
            except ValueError:
                continue
            i = a.pop("id", None)
            if i == 0:                                # the answer to the art, in the protocol both speak
                with self.lock:
                    ours = a.get("protocol") == MIND_PROTOCOL
                    ready = self.proc is proc and ours and (a.get("acts") or 0) > 0
                    if ready:
                        self.ready, self.acts, self.wait = True, a["acts"], MIND_RETRY[0]
                if ready:
                    self.said = None
                    log.info("mind: ready, %s", a.get("why"))
                else:
                    self._trouble(f"it does not know the art ({a.get('why')})" if ours else
                                  f"it speaks protocol {a.get('protocol')}, the bridge {MIND_PROTOCOL}")
                continue
            with self.lock:
                waiter = self.pending.pop(i, None)
            if waiter:
                waiter[1] = a
                waiter[0].set()
        proc.stdout.close()
        code = proc.wait()
        try: proc.stdin.close()
        except Exception: pass
        with self.lock:
            if self.proc is not proc:
                return                                # stopped on purpose
            out, self.proc, self.out, self.ready = self.out, None, None, False
            waiting, self.pending = list(self.pending.values()), {}
        self._close(out)
        for w in waiting:
            w[0].set()
        self._trouble(f"it stopped (exit {code}{': ' + self.error if self.error else ''})")
        self._later()

    def ask(self, signal, **context):
        """The mind's answer to a signal ({"play": act, "why": ...} or {"why": ...}), or None without one in time."""
        with self.lock:
            proc = self.proc
            if not proc or not self.ready:
                return None
            self.n += 1
            i, waiter = self.n, [threading.Event(), None]
            self.pending[i] = waiter
        if not self._send(proc, {"id": i, "signal": signal, "now": round(time.time(), 3), **context}):
            with self.lock:
                self.pending.pop(i, None)
            return None
        if not waiter[0].wait(self.answer):
            with self.lock:
                self.pending.pop(i, None)
                self.slow += 1
                slow = self.slow
            self._trouble(f"no answer within {self.answer * 1000:.0f} ms")
            if slow >= 3:                             # stuck: start it again later
                self.stop()
                self._later()
            return None
        self.slow = 0
        return waiter[1]


class Calendar:
    """Polls your Google Calendar's private iCal link (config.json "calendar_ics") every 5 minutes
    and writes the next day and a half of timed meetings to meetings.json, which drives the
    teal countdown and the "meeting time" animation. Recurring meetings are expanded properly;
    all-day events, cancelled events, events marked "free", and (if "my_email" is set)
    meetings you've declined are skipped. Nothing leaves your Mac except the fetch itself."""

    def __init__(self):
        self.wake = threading.Event()
        threading.Thread(target=self._run, daemon=True).start()

    def refresh_now(self):
        self.wake.set()

    def _run(self):
        while True:
            try:
                self.refresh()
            except Exception as e:
                log.info("calendar refresh failed: %s", e)
            self.wake.wait(CALENDAR_EVERY)        # or sooner if someone asks (POST /calendar)
            self.wake.clear()

    def refresh(self):
        try:
            cfg = json.load(open(CONFIG_FILE))
        except Exception:
            return
        url = (cfg.get("calendar_ics") or "").strip()
        if not url:
            return
        import datetime, urllib.request
        import icalendar, recurring_ical_events
        data = urllib.request.urlopen(url, timeout=20).read()
        cal = icalendar.Calendar.from_ical(data)
        now = datetime.datetime.now(datetime.timezone.utc)
        me = (cfg.get("my_email") or "").strip().lower()
        out = []
        for e in recurring_ical_events.of(cal).between(now - datetime.timedelta(hours=1), now + datetime.timedelta(hours=36)):
            st = e.get("DTSTART").dt
            if not isinstance(st, datetime.datetime):
                continue                                   # all-day
            if str(e.get("STATUS", "")).upper() == "CANCELLED" or str(e.get("TRANSP", "")).upper() == "TRANSPARENT":
                continue
            if me:
                atts = e.get("ATTENDEE") or []
                atts = atts if isinstance(atts, list) else [atts]
                if any(me in str(a).lower() and str(a.params.get("PARTSTAT", "")).upper() == "DECLINED" for a in atts):
                    continue
            en = e.get("DTEND").dt if e.get("DTEND") else st + datetime.timedelta(minutes=30)
            if st.tzinfo is None: st = st.astimezone()
            if en.tzinfo is None: en = en.astimezone()
            out.append({"start": st.timestamp(), "end": en.timestamp(), "title": str(e.get("SUMMARY", ""))[:80]})
        out.sort(key=lambda m: m["start"])
        write_private(MEETINGS_FILE, json.dumps(out))
        log.info("calendar: %d upcoming meetings", len(out))


# ---- Claude accounts ----
# Each account can run as its own copy of the Claude app: personal with the default
# folders, any other with --user-data-dir=~/Library/Application Support/Claude-<Name> and
# CLAUDE_CONFIG_DIR=~/.claude-<name>. Personal is the plain default everywhere in the bridge; another
# account's Chat/Cowork sessions are "app:<account>:<name>" and its usage keys "<account>:five_hour".
PERSONAL = "personal"
APP_SUPPORT = os.path.expanduser("~/Library/Application Support")


def account_of_config(path):
    """The account behind a Claude Code path, e.g. a hook's transcript_path (~/.claude-work/... -> work)."""
    m = re.search(r"/\.claude-([^/]+)/", path) if isinstance(path, str) else None
    return m.group(1).lower() if m else PERSONAL


def account_of_data_dir(path):
    """The account behind a Claude app data folder (.../Application Support/Claude-Work -> work)."""
    name = os.path.basename((path or "").rstrip("/"))
    return name[len("Claude-"):].lower() if name.startswith("Claude-") else PERSONAL


def account_of_pid(pid):
    """Which account a running copy of the Claude app belongs to (from its --user-data-dir)."""
    try:
        cmd = subprocess.run(["ps", "-o", "command=", "-p", str(pid)], capture_output=True, text=True, timeout=2).stdout
    except Exception:
        return None
    m = re.search(r"--user-data-dir=(.+?)(?= --|$)", cmd.strip())
    return account_of_data_dir(m.group(1)) if m else PERSONAL


class Focus:
    """What you're looking at: whether the Claude app is in front, and which Code session it shows.

    The desktop app logs "LocalSessions.setFocusedSession: sessionId=local_…" whenever you switch
    Code sessions, and keeps a small file per session (claude-code-sessions/…/local_….json) whose
    cliSessionId is the session_id the hooks report. Chat/Cowork pages on screen come from the
    app watcher instead (AppPages.visible).

    With two accounts running, both copies of the app write to the same log. A session id says
    which copy it came from (its file is in that copy's data folder); "null" (no Code session
    showing) doesn't, so it's put down to the copy in front, or the one that was in front last."""

    LOGS = os.path.expanduser("~/Library/Logs/Claude")
    SUPPORT = APP_SUPPORT                 # Claude/ (personal), Claude-Work/ ... each with claude-code-sessions/
    FOCUS_RE = re.compile(r"setFocusedSession: sessionId=(local_[0-9a-f-]+|null)")

    def __init__(self, start=True):
        self.front, self._log, self._pos, self._map = False, None, 0, {}
        self.account, self.last_account = None, PERSONAL   # the Claude copy in front (None: none is), and the last one that was
        self.focused = {}                                 # account -> cli session id showing in that copy's Code tab
        self._pids = {}
        if start:
            threading.Thread(target=self._run, daemon=True).start()

    @property
    def code_session(self):
        """The Code session showing in the Claude copy in front (or the one in front last)."""
        return self.focused.get(self.account or self.last_account)

    def _cli_id(self, local):
        """(account, cliSessionId) for a desktop Code session; misses aren't cached (the file may come later)."""
        if local not in self._map:
            files = glob.glob(os.path.join(glob.escape(self.SUPPORT), "Claude*", "claude-code-sessions", "*", "*", local + ".json"))
            if not files:
                return None, None
            path = files[0]
            acct = account_of_data_dir(path[:path.index(os.sep + "claude-code-sessions" + os.sep)])
            try:
                with open(path) as f: self._map[local] = (acct, json.load(f).get("cliSessionId"))
            except Exception: return acct, None
        return self._map[local]

    def _apply(self, local):
        if local == "null":
            self.focused[self.account or self.last_account] = None
            return
        acct, cli = self._cli_id(local)
        self.focused[acct or self.account or self.last_account] = cli

    def set_front(self, account):
        """account: the Claude copy now in front, or None when another app is."""
        self.front, self.account = account is not None, account
        if account:
            self.last_account = account

    def _front_account(self, info):
        """From `lsappinfo info -only bundleid -only pid` output: the Claude copy in front, or None."""
        if "com.anthropic.claudefordesktop" not in info:
            return None
        m = re.search(r'"pid"=(\d+)', info)
        if not m:
            return PERSONAL
        pid = int(m.group(1))
        if pid not in self._pids:
            if len(self._pids) > 50: self._pids.clear()
            self._pids[pid] = account_of_pid(pid)
        return self._pids[pid] or PERSONAL

    def _poll_log(self):
        logs = sorted(glob.glob(os.path.join(self.LOGS, "main*.log")), key=os.path.getmtime)
        if not logs: return
        if logs[-1] != self._log:                    # first run or the app rotated its log
            self._log = logs[-1]
            size = os.path.getsize(self._log)
            with open(self._log, "rb") as f:          # catch up from the recent past
                f.seek(max(0, size - 4_000_000)); hits = self.FOCUS_RE.findall(f.read().decode(errors="replace"))
            if hits: self._apply(hits[-1])
            self._pos = size
            return
        size = os.path.getsize(self._log)
        if size < self._pos: self._pos = 0
        if size > self._pos:
            with open(self._log, "rb") as f:
                f.seek(self._pos); hits = self.FOCUS_RE.findall(f.read().decode(errors="replace"))
            self._pos = size
            if hits: self._apply(hits[-1])

    def _run(self):
        import subprocess
        if not shutil.which("lsappinfo"):            # not a Mac: nothing to watch
            log.info("focus: no lsappinfo here, so the app in front is not watched")
            return
        while True:
            try:
                info = subprocess.run(["lsappinfo", "info", "-only", "bundleid", "-only", "pid", subprocess.run(["lsappinfo", "front"], capture_output=True, text=True).stdout.strip()],
                                      capture_output=True, text=True, timeout=2).stdout
                self.set_front(self._front_account(info))
                self._poll_log()
            except Exception as e:
                log.info("focus check failed: %s", e)
            time.sleep(1.5)


class Sounds:
    """Plays a moment's sound (sounds/<moment>_<pick>.wav) through afplay. Sage's voice is not made yet, so nothing
    installs sounds.json and without it every moment is silent. Settings are re-read whenever sounds.json changes,
    so flipping "enabled" (POST /sound, or by hand) takes effect immediately.
      {"enabled": true, "volume": 1.0, "quiet_at_night": true,
       "moments": {"needs_you": {"on": true, "pick": ["a", "c"]}, ...}}
    Several picks: a random one each time, never the same one twice in a row."""

    def __init__(self):
        self.lock, self.cfg, self.mtime = threading.Lock(), {}, None
        self.last_any, self.last_at, self.last_pick, self.proc = 0.0, {}, {}, None

    def settings(self):
        try:
            m = os.path.getmtime(SOUNDS_FILE)
            if m != self.mtime:
                with open(SOUNDS_FILE) as f:
                    self.cfg = json.load(f)
                self.mtime = m
        except FileNotFoundError:
            self.cfg, self.mtime = {}, None
        except Exception as e:
            log.info("can't read %s: %s", SOUNDS_FILE, e)     # keep the last good settings
        return self.cfg

    def set_enabled(self, value):
        with self.lock:
            cfg = dict(self.settings())
            cfg["enabled"] = (not cfg.get("enabled", False)) if value == "toggle" else bool(value)
            write_private(SOUNDS_FILE, json.dumps(cfg, indent=2))
            log.info("sounds %s", "on" if cfg["enabled"] else "off")
            return cfg["enabled"]

    def play(self, moment, force=False):
        """Play one of the picked versions of a moment. force skips every check (for testing)."""
        with self.lock:
            cfg, now = self.settings(), time.time()
            m = (cfg.get("moments") or {}).get(moment, {})
            picks = m.get("pick") or []
            if not force:
                if not cfg.get("enabled") or not m.get("on") or not picks:
                    return False                              # switched off: nothing worth logging
                why = ("same sound %.0fs ago" % (now - self.last_at[moment]) if now - self.last_at.get(moment, 0) < SOUND_REPEAT else
                       "another sound %.1fs ago" % (now - self.last_any) if now - self.last_any < SOUND_GAP and moment not in URGENT_SOUNDS else None)
                if why:
                    log.info("sound %s skipped: %s", moment, why); return False
            if not picks:
                picks = sorted(os.path.basename(p)[len(moment) + 1:-4] for p in glob.glob(os.path.join(SOUNDS_DIR, moment + "_?.wav")))
            pool = [k for k in picks if k != self.last_pick.get(moment)] or picks
            if not pool:
                return False
            k = random.choice(pool)
            path = os.path.join(SOUNDS_DIR, f"{moment}_{k}.wav")
            if not os.path.exists(path):
                log.info("sound %s missing", path)
                return False
            if self.proc and self.proc.poll() is None:
                self.proc.terminate()                         # one voice at a time
            try:
                self.proc = subprocess.Popen(["afplay", "-v", str(cfg.get("volume", 1.0)), path],
                                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except Exception as e:
                log.info("afplay failed: %s", e); return False
            self.last_any = self.last_at[moment] = now
            self.last_pick[moment] = k
            log.info("sound %s %s", moment, k)
            return True


def _hex(c): return [int(c[i:i + 2], 16) for i in (0, 2, 4)]
def _mix(a, b, k): A, B = _hex(a), _hex(b); return "".join(f"{round(x + (y - x) * k):02X}" for x, y in zip(A, B))


# --- vivid blending: OKLCH, around the colour wheel (a straight RGB blend from orange toward
# blue/teal passes through grey).
def _s2l(c): return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
def _l2s(c): return 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def hex_to_oklch(h):
    import math
    r, g, b = (_s2l(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4))
    l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ** (1 / 3)
    m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ** (1 / 3)
    s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ** (1 / 3)
    L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
    A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    return L, math.hypot(A, B), (math.degrees(math.atan2(B, A)) + 360) % 360


def oklch_to_hex(L, C, H):
    import math
    for _ in range(40):                       # pull chroma in until it fits sRGB
        A, B = C * math.cos(math.radians(H)), C * math.sin(math.radians(H))
        l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
        m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
        s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3
        rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
               -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
               -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
        if all(-0.002 <= v <= 1.002 for v in rgb):
            return "".join(f"{round(_l2s(min(1, max(0, v))) * 255):02X}" for v in rgb)
        C *= 0.93
    return "888888"


def meeting_blend(base, t):
    """Countdown colour: from the current colour, hue going down (through pink and purple) to blue."""
    L1, C1, H1 = hex_to_oklch(base)
    L2, C2, H2 = hex_to_oklch(MEETING_COLOUR)
    dh = H2 - H1
    if dh > 0: dh -= 360
    return oklch_to_hex(L1 + (L2 - L1) * t, max(0.13, C1 + (C2 - C1) * t), (H1 + dh * t + 360) % 360)


def usage_colour(frac):
    frac = max(0.0, min(1.0, frac))
    for (f0, c0), (f1, c1) in zip(USAGE_STOPS, USAGE_STOPS[1:]):
        if frac <= f1:
            return _mix(c0, c1, 0 if f1 == f0 else (frac - f0) / (f1 - f0))
    return USAGE_STOPS[-1][1]


class Buddy:
    def __init__(self, dev=None, focus=None, sounds=None, start=True, emulator=None, mind=None, art=None):
        self.lock = threading.Lock()
        self.mind = mind               # Sage's mind (class Mind): it chooses the acts; without it, the plain events and the board's own picks
        self.acts = art_acts(art) if art else None     # the acts the art holds (None: not known, so not checked)
        self.mind_said = {}            # signal -> the mind's last "nothing" and why, so it is logged once
        self.next_wait_ask = 0.0
        self.told_battery = None       # the battery (usage left) the mind was last told
        self.sessions = {}            # session_id -> {"state", "t", "cwd"}
        self.last_event = 0.0
        self.sent_mood = None
        self.sent_overlay = None
        self.celebrate_until = 0.0
        self.usage = {}                # from the status line: five_hour / seven_day pct + resets
        self.sent_colour = None
        self.meeting_alerted = set()   # meeting start times we've already announced
        self.last_oops = 0.0
        self.resync_at = 0.0
        self.sounds = sounds or Sounds()
        self.last_active = 0.0         # last time you did something (prompt, answer, new session)
        self.last_up = time.time()     # last time it was showing anything but sleep (night waits NIGHT_SETTLE after it)
        self.goodnight_night = None    # which night we've already said goodnight for
        self.woke_at = 0.0
        self.working_since, self.long_played = None, False
        self.next_fidget = time.time() + random.uniform(*FIDGET_EVERY)
        self.focus = focus or Focus()
        self.meeting_dismissed = set()            # meeting starts you've tapped to silence
        self.last_beat = 0.0
        self.saved = None                         # last state.json we wrote
        self.letters = {}                         # Slack: VIP DMs you haven't read, channel -> {"from", "ts", "since"}
        self.last_message = 0.0                   # Slack: the last DM or mention noticed
        self.clips_sent = {}                      # clip name -> file time of the copy the board has
        self.next_idle = time.time() + random.uniform(*IDLE_EVERY)
        self.next_busy = time.time() + random.uniform(*BUSY_EVERY)
        # what kind of work is going on, for Sage to show (work_now_locked): the tool calls lately, each
        # [start, kind, from the main session, end or None while it runs, session], those still running by tool_use_id,
        # and the agents out (agent_id -> when it started)
        self.calls, self.running, self.agents = [], {}, {}
        self.next_work = 0.0
        self.errors = {}                          # the editor's error count, by its window's token
        self.napping = False                      # POST /nap: asleep now, whatever works, until it is woken
        self.started = time.time()                # counts as you being around, until it knows better
        self.load_state()
        # the panel in VS Code (tools/vscode): its streams, what plays, the clock as the board said it, the board's
        # answers awaited, the mind's recent decisions, the readouts on, and the mind switched off from it
        self.listeners, self.state_streamed, self.decisions, self.waiters = [], None, [], []
        self.playing, self.clock, self.wifi, self.seen_at, self.next_wifi = None, None, None, 0.0, 0.0
        self.tap_g = None               # the board's tap threshold as it last said it ("i", "T"), None until then
        self.board_lock, self.board_wait = threading.Lock(), BOARD_WAIT
        self.readouts = {"turns": False, "frames": False}
        self.lengths = art_lengths(art) if art else {}
        self.art_path = art
        self.mind_off = read_config().get("mind_off") is True
        self.mind_factory = None                  # makes the mind when it is switched on and there was none (main sets it)
        self.dev = dev or Device(self.resend, self.board_line, emulator)
        self.dev.on_sent, self.dev.streaming = self.sent_line, self.streaming
        if start:
            threading.Thread(target=self._tick, daemon=True).start()

    # ---- surviving restarts ----
    # Code sessions, usage readings and a few "already done that" markers are kept in state.json so
    # reinstalling or restarting the bridge doesn't forget a pending "needs you" or unread result.
    # Chat/Cowork ("app:") sessions aren't kept: the app watcher re-reports them within seconds.
    def state_locked(self):
        return {"sessions": {k: v for k, v in self.sessions.items() if not k.startswith("app:")},
                "usage": self.usage, "last_event": self.last_event, "last_active": self.last_active,
                "goodnight_night": self.goodnight_night,
                "meeting_dismissed": sorted(self.meeting_dismissed), "meeting_alerted": sorted(self.meeting_alerted),
                "letters": self.letters}

    def save_state(self):
        with self.lock:
            data = json.dumps(self.state_locked(), sort_keys=True)
        if data == self.saved:
            return
        write_private(STATE_FILE, data)
        self.saved = data

    def load_state(self):
        try:
            with open(STATE_FILE) as f:
                st = json.load(f)
        except FileNotFoundError:
            return
        except Exception as e:
            log.info("ignoring unreadable %s: %s", STATE_FILE, e); return
        if not isinstance(st, dict):
            log.info("ignoring unreadable %s: not an object", STATE_FILE); return
        now, kept = time.time(), lambda x: x.items() if isinstance(x, dict) else ()
        sessions = {k: saved_session(v) for k, v in kept(st.get("sessions"))}
        self.sessions = {k: v for k, v in sessions.items() if v and now - v["t"] < FORGET}
        self.usage = {k: w for k, w in ((k, saved_usage(w)) for k, w in kept(st.get("usage"))) if w}
        self.last_event = number(st.get("last_event")) or 0.0
        self.last_active = number(st.get("last_active")) or 0.0
        self.goodnight_night = st.get("goodnight_night") if isinstance(st.get("goodnight_night"), str) else None
        starts = lambda x: {number(t) for t in x if number(t) is not None} if isinstance(x, list) else set()
        self.meeting_dismissed = starts(st.get("meeting_dismissed"))
        self.meeting_alerted = starts(st.get("meeting_alerted"))
        self.letters = {k: v for k, v in kept(st.get("letters")) if isinstance(v, dict) and number(v.get("since"))}
        log.info("restored %d session(s) from %s", len(self.sessions), STATE_FILE)

    # ---- session bookkeeping ----
    def hook(self, p):
        ev, sid, now = p.get("hook_event_name", ""), str(p.get("session_id") or "?"), time.time()
        event = None
        with self.lock:
            fresh = now - self.last_event > HELLO_AFTER
            self.last_event = now
            s = self.sessions.setdefault(sid, {"state": "idle", "t": now, "cwd": p["cwd"] if isinstance(p.get("cwd"), str) else ""})
            if p.get("transcript_path"):
                s["account"] = account_of_config(p["transcript_path"])
            state = None
            if ev == "SessionStart":
                state = "idle"
                if p.get("source") in (None, "startup", "resume"):
                    self.last_active = now
                if fresh and self.mood_locked(now) in ("idle", "night"):
                    event = "hello"
            elif ev == "UserPromptSubmit":
                state = "working"
                s.pop("unseen", None)           # you're back in this session: result seen
                self.last_active = now
                self.sound("on_it")
            elif ev == "PreToolUse":
                state = "alert" if p.get("tool_name") in ("AskUserQuestion", "ExitPlanMode") else "working"
            elif ev in ("PermissionRequest", "Elicitation"):
                state = "alert"
            elif ev in ("PostToolUse", "PermissionDenied", "ElicitationResult"):
                state = "working"
            elif ev == "PostToolUseFailure":
                state = "working"
                if now - self.last_oops > OOPS_GAP and not p.get("is_interrupt"):
                    event = "oops"                # only played if he's showing "working" (see below)
            elif ev == "Notification":
                kind = (p.get("notification_type") or "").lower()
                if kind in NEEDS_YOU:
                    state = "alert"
                # idle_prompt ("still waiting for your input") and the rest aren't new requests: ignore
            elif ev in ("Stop", "StopFailure"):
                state = "done"
            elif ev == "SessionEnd":
                self.sessions.pop(sid, None)
            if state:
                self._set(s, state, now)
            work = self.track_work_locked(ev, p, sid, now)
            busy = self.base_locked(now, skip=s) in ("alert", "working")     # other work still going on
            if event == "oops":
                # a failure never interrupts "needs you": only show it while he's working
                if self.base_locked(now) == "working":
                    self.last_oops = now
                else:
                    event = None
            log.info("hook %s %s%s -> %s", ev, sid[:8], "" if s.get("account", PERSONAL) == PERSONAL else " (%s)" % s["account"], state or "-")
        self.update()                                   # the mood first: an act sent before it is lost on the way there
        act = self.hook_act(ev, p, event, busy)
        if act is None and event and self.holds(event):  # no mind: the plain event, if the art has it
            self.event(event)
        if event and not (act and event == "oops"):     # an act for the failure stands in for the plain "oops"
            self.sound({"hello": "hello", "oops": "uh_oh"}[event])
        if work:                                        # an agent sent out or back: told at once, played when Sage is free
            with self.lock:
                agents = len(self.agents)
            self.react("work", kind=work, agents=agents)

    def track_work_locked(self, ev, p, sid, now):
        """Keep what kind of work is going on, from the tool's name and a Bash command's first program and nothing more:
        the calls lately, those still running, the agents out. "delegate" or "returned" when an agent is sent out or
        comes back, which Sage is told at once."""
        main, tid = not p.get("agent_id"), p.get("tool_use_id")     # (a hook fired inside a subagent carries its agent_id)
        if ev == "PreToolUse":
            kind = work_kind(p)
            if kind == "delegate":
                return kind
            if kind:
                call = [now, kind, main, None if tid else now, sid]
                self.calls = [c for c in self.calls if c[3] is None or now - c[3] < WORK_WINDOW] + [call]
                if tid:
                    self.running[tid] = call
        elif ev in ("PostToolUse", "PostToolUseFailure", "PermissionDenied"):
            call = self.running.pop(tid, None) if tid else None
            if call:
                call[3] = now
        elif ev == "SubagentStart" and p.get("agent_id"):
            self.agents[p["agent_id"]] = now
        elif ev == "SubagentStop" and p.get("agent_id"):
            self.agents.pop(p["agent_id"], None)
            return "returned"
        elif ev in ("UserPromptSubmit", "Stop", "StopFailure", "SessionEnd") and main:
            # (a call interrupted never gets its answer: the session's own stop or next prompt ends what it left running)
            for t, call in list(self.running.items()):
                if call[4] == sid and call[2]:
                    call[3] = now
                    del self.running[t]
        return None

    def work_now_locked(self, now):
        """The kind of work of the moment (design/sheets/28-real-work.png): what most tool calls of the last WORK_WINDOW
        seconds were, a call still running counting and the main session's calls double; "think" once nothing has
        started or run for THINK_AFTER seconds. None before any call."""
        for t, call in list(self.running.items()):
            if now - call[0] > RUNNING_AT_MOST:
                call[3] = call[0]
                del self.running[t]
        for a, at in list(self.agents.items()):
            if now - at > FORGET:
                del self.agents[a]
        if not self.calls:
            return None
        if not self.running and now - max(c[3] for c in self.calls) >= THINK_AFTER:
            return "think"
        score = {}
        for start, kind, main, end, _ in self.calls:
            if end is None or end > now - WORK_WINDOW:
                score[kind] = score.get(kind, 0) + (2 if main else 1) + (start - now) * 1e-4     # (a tie: the latest)
        return max(score, key=score.get) if score else self.calls[-1][1]

    def hook_act(self, ev, p, event, busy):
        """A hook told to Sage's mind, a signal at a time until one plays an act: what kind of command it was (never the
        command), a finish, a compaction, a hello, a failure. The act played, "" for none, None without a mind."""
        asks = []
        if ev in ("PostToolUse", "PostToolUseFailure") and p.get("tool_name") == "Bash":
            kind = command_kind((p.get("tool_input") or {}).get("command") or "", ev == "PostToolUse", p)
            if kind:
                asks.append((kind, {"ok": ev == "PostToolUse"}))
        elif ev == "Stop":
            asks.append(("done", {"busy": busy}))
        elif ev == "PreCompact":
            asks.append(("compact", {}))
        if event:
            asks.append((event, {}))
        if not asks:
            return None if not self.mind_up() else ""
        for signal, context in asks:
            act = self.react(signal, **context)
            if act != "":
                return act
        return ""

    def editor(self, p):
        """What happened in VS Code (tools/vscode, POST /editor), a kind and nothing more, told to Sage's mind as its
        signals: tests, a build, a commit, a push and a failure as from Claude Code's hooks; a save, a debug session and
        the editor's errors going up, down or to none as its own. A task or a test starting is only logged: Sage has no
        act for it yet."""
        kind, ok = p["kind"], p.get("ok")
        log.info("editor: %s%s", kind, "" if ok is None else " worked" if ok else " failed")
        if kind in ("build", "test") and ok is not None:
            self.react("build" if kind == "build" else "tests", ok=ok, source="editor")
        elif kind in ("task", "command") and ok is False:
            self.react("oops", source="editor")
        elif kind in ("commit", "push"):
            self.react(kind, ok=True, source="editor")
        elif kind == "save":
            self.react("save", source="editor")
        elif kind in ("debug_start", "debug_end"):
            self.react("debug", phase=kind[6:], source="editor")
        elif kind == "problems" and "count" in p:
            n, window = p["count"], p.get("window", "")
            with self.lock:
                before = self.errors.pop(window, None)
                self.errors[window] = n
                while len(self.errors) > 20:                 # (windows long closed)
                    self.errors.pop(next(iter(self.errors)))
            # (the first count of a window is where it starts, not a change)
            if before is not None and n != before:
                self.react("problems", count=n, change="clear" if n == 0 else "up" if n > before else "down", source="editor")

    def external(self, sid, state, stale=None, account=PERSONAL):
        """State from a non-hook source (the app watcher for Chat and Cowork)."""
        now = time.time()
        with self.lock:
            fresh = now - self.last_event > HELLO_AFTER
            self.last_event = now
            s = self.sessions.setdefault(sid, {"state": "idle", "t": now, "cwd": ""})
            s["account"] = account
            if state in ("working", "alert") and s.get("state") == "done":
                s.pop("unseen", None)           # a new message in that conversation: result seen
            if state == "working" and s.get("state") in ("idle", "done"):
                self.last_active = now          # you just sent a message there
            self._set(s, state, now)
            s["stale"] = stale
            log.info("app %s -> %s", sid[:40], state)
        self.update()

    def forget(self, sid):
        with self.lock:
            if self.sessions.pop(sid, None) is not None:
                log.info("app %s -> gone", sid[:40])
        self.update()

    # ---- Slack ----
    def letter_hold(self):
        try: return float(read_config().get("slack_vip_minutes") or 0) * 60 or SLACK_VIP_HOLD
        except (TypeError, ValueError): return SLACK_VIP_HOLD

    def letters_locked(self, now):
        """VIP letters still worth holding up (each lasts until read, or letter_hold() at most). A timed-out
        one is kept, marked expired, so the same unread message doesn't bring it straight back."""
        hold = self.letter_hold()
        for l in self.letters.values():
            if not l.get("expired") and now - l["since"] > hold:
                log.info("slack: letter from %s timed out", l.get("from"))
                l["expired"] = True
        return {ch: l for ch, l in self.letters.items() if not l.get("expired")}

    def slack_letter(self, ch, sender, ts):
        """An unread DM from a VIP (ts: Slack's id for the newest one): the letter mood."""
        with self.lock:
            if (self.letters.get(ch) or {}).get("ts") == ts:
                return False
            new = ch not in self.letters_locked(time.time())
            self.letters[ch] = {"from": sender, "ts": ts, "since": time.time()}
        log.info("slack: letter from %s", sender)
        if new:
            self.sound("slack_vip")
        self.update()
        return True

    def slack_read(self, ch):
        """Slack no longer counts that VIP's DM as unread: put the letter away."""
        with self.lock:
            l = self.letters.pop(ch, None)
        if l:
            log.info("slack: letter from %s read", l.get("from"))
            self.update()

    def slack_message(self, sender, kind):
        """A DM or @-mention from anyone else, noticed: True when it is a moment for one (not while something needs you,
        at the meeting alarm, mid-celebration, at night, or within MESSAGE_GAP of the last). Sage has no act for it yet
        (the paper plane the bridge sent for one was Lump's, and left with his art)."""
        now = time.time()
        with self.lock:
            mood = self.mood_locked(now)
            if mood in ("alert", "meeting", "done", "night") or now - self.last_message < MESSAGE_GAP:
                log.info("slack: %s from %s, not now (%s)", kind, sender, mood if mood in ("alert", "meeting", "done", "night") else "one just came")
                return False
            self.last_message = now
        log.info("slack: %s from %s (no act for it yet)", kind, sender)
        return True

    def _set(self, s, state, now):
        """Record a session's new state; a finish starts a celebration and a "check me" mark."""
        was = s.get("state")
        s["state"], s["t"] = state, now
        if state == "alert" and was != "alert":
            s.pop("nagged", None)
            s.pop("snooze", None)                   # a new request: no longer snoozed
            self.sound("needs_you")
        elif was == "alert" and state == "working":
            self.last_active = now                  # you answered: he's back to work
            self.sound("thanks")
        if state == "done" and was != "done":
            watching = self.on_screen_locked(s)
            if not watching:
                s["unseen"] = now                   # finished while you weren't looking at it
            # celebrate briefly if other things are still going on, longer if it's all quiet
            busy = self.base_locked(now, skip=s) in ("alert", "working")
            self.celebrate_until = max(self.celebrate_until, now + (CELEBRATE_SECS if busy else DONE_SECS))
            if not watching:                        # you can already see that reply: no need to call out
                self.sound("finished_while_busy" if busy else "finished")
            else:
                log.info("sound finished skipped: you're looking at it")

    def board_line(self, text):
        if text.startswith(READOUTS):
            return self.push("readout", text)
        if text.startswith("ok "):
            return self.answered(text)
        if text in ("clock on", "clock off", "clock idle"):
            # (the board's clock as it says it; a replica follows it rather than run its own)
            with self.lock:
                self.clock = {**(self.clock or {}), "state": text[6:]}
            self.push("replica", "C off" if text == "clock off" else "C on")
            return self.stream_state()
        if text == "tap":
            self.tapped()
        elif text.startswith("spun "):
            try: turns = float(text[5:])
            except ValueError: turns = 1.0
            self.spun(max(0.0, min(turns, 50.0)))
        elif text.startswith("moved "):
            try: g = float(text[6:])
            except ValueError: g = 0.2
            self.moved(max(0.0, min(g, 8.0)))
        elif text == "shake" or text.startswith("shake "):
            try: secs = float(text[6:] or 3)
            except ValueError: secs = 3.0
            self.shaken(max(0.0, min(secs, 10.0)))
        elif text.startswith("clip gone "):          # it made room for a newer clip: send this one again when it's next asked for
            self.clips_sent.pop(text[10:].strip(), None)

    def tapped(self):
        """You tapped the glass (the board only says so while the bridge is there). What it means depends on what Sage
        is showing: meeting alarm -> silence it; needs you -> "seen it", snooze 2 min (amber dots stay); awake with
        unread results -> mark them read so it can sleep. Then the mind chooses its answer, its patience counting the
        poke; with no mind the board picks one of the art's taps itself."""
        now = time.time()
        with self.lock:
            mood, base = self.mood_locked(now), self.base_locked(now)
            m = self.next_meeting(now)
            if mood == "meeting" and m:
                self.meeting_dismissed.add(m["start"]); what = "meeting alarm silenced"
            elif base == "alert":
                for st in self.sessions.values():
                    if self._effective(st, now) == "alert":
                        st["snooze"] = now + TAP_SNOOZE
                what = "needs-you snoozed"
            elif base == "awake":
                for st in self.sessions.values():
                    st.pop("unseen", None)
                what = "marked as read"
            else:
                what = "a poke"
            self.last_active, self.napping = now, False
            frac = self.usage_frac(now)
        log.info("tap: %s", what)
        self.update()
        if self.react("tap", mood=mood, battery=None if frac is None else round(1 - frac, 2)) is None:   # a poke: its patience
            self.event("tap")

    def nap(self):
        """Asleep now (POST /nap), whatever works, until a touch or a move wakes it or something needs you."""
        with self.lock:
            self.napping = True
        log.info("nap: asleep until woken")
        self.update()

    def spun(self, turns):
        """You spun the cube on the desk: it counts as you being there; the mind makes it dizzy, cross if overdone."""
        now = time.time()
        with self.lock:
            was = self.mood_locked(now)
            self.last_active, self.napping = now, False
            frac = self.usage_frac(now)
        log.info("spun: %.1f turns (%s)", turns, was)
        self.update()
        if self.react("spun", mood=was, turns=round(turns, 1), battery=None if frac is None else round(1 - frac, 2)) is None:
            self.event("tap_dizzy")

    def moved(self, g):
        """The cube was slid, tilted or nudged, short of a shake (g: how hard). It counts as you being there, so asleep it
        wakes; the mind is told the mood it was in, and wakes it crosser the harder (asleep), or looks at you (awake)."""
        now = time.time()
        with self.lock:
            was = self.mood_locked(now)
            self.last_active, self.napping = now, False
            frac = self.usage_frac(now)
        log.info("moved: %.2f g (%s)", g, was)
        self.update()
        self.react("moved", mood=was, strength=round(g, 2), battery=None if frac is None else round(1 - frac, 2))

    def shaken(self, secs=3.0):
        """You moved the cube hard for one to three seconds or more: the mind chooses (dizzy, loosened into glyphs from
        three seconds, or cross when its patience has run out); with no mind, the board's own answer."""
        now = time.time()
        with self.lock:
            was = self.mood_locked(now)
            self.last_active, self.napping = now, False
            frac = self.usage_frac(now)
        log.info("shake: %.1f s (%s)", secs, was)
        self.update()
        if self.react("shake", mood=was, seconds=round(secs, 1), battery=None if frac is None else round(1 - frac, 2)) is None:
            self.event("glyph_dissolve" if secs >= 3 else "tap_dizzy")

    def sound(self, moment):
        """Play a moment's sound, unless it's night and you've not been around for a while
        (goodnight is the exception: it's the last thing it says)."""
        now = time.time()
        h = time.localtime(now).tm_hour
        night = night_hour(h)
        if (night and moment != "goodnight" and now - self.last_active > NIGHT_AWAKE
                and self.sounds.settings().get("quiet_at_night", True)):
            log.info("sound %s skipped: night and you've been away", moment); return False
        return self.sounds.play(moment)

    def on_screen_locked(self, s):
        """Is this session's conversation showing in the Claude app, with the app in front?"""
        if not self.focus.front:
            return False
        sid = next((k for k, v in self.sessions.items() if v is s), None)
        if sid is None: return False
        if sid.startswith("app:"):
            app = getattr(self, "app", None)
            return bool(app) and app.showing(sid[4:], getattr(self.focus, "account", None))
        return sid == self.focus.code_session

    def clear_seen_locked(self):
        for s in self.sessions.values():
            if s.get("unseen") and self.on_screen_locked(s):
                s.pop("unseen", None)

    def _effective(self, s, now):
        st, age = s["state"], now - s["t"]
        limit = s.get("stale") or STALE.get(st)
        if st in STALE and limit and age > limit:
            return "idle"
        if st == "alert" and s.get("snooze", 0) > now:
            return "snoozed"                        # you tapped to say "seen it": hold off nagging
        return "idle" if st == "done" else st

    def counts_locked(self, now):
        for sid, s in list(self.sessions.items()):
            if now - s["t"] > FORGET:
                del self.sessions[sid]
        self.clear_seen_locked()                    # looking at it counts as reading it
        eff = [self._effective(s, now) for s in self.sessions.values()]
        unseen = sum(1 for s in self.sessions.values() if s.get("unseen") and now - s["unseen"] < UNSEEN_SECS)
        return {"alert": eff.count("alert") + eff.count("snoozed"), "working": eff.count("working"), "unseen": unseen}

    def base_locked(self, now, skip=None):
        """Most urgent ongoing state across sessions: alert > working > awake (something finished
        that you haven't looked at yet) > asleep (idle, or night)."""
        eff = {self._effective(s, now) for s in self.sessions.values() if s is not skip}
        if "alert" in eff: return "alert"
        if "working" in eff: return "working"
        if "snoozed" in eff or any(s.get("unseen") and now - s["unseen"] < UNSEEN_SECS for s in self.sessions.values() if s is not skip):
            return "awake"
        if not night_hour(time.localtime(now).tm_hour) and now - max(self.last_active, self.started) < AWAY_SLEEP:
            return "idle"
        # just been up to something (or you have): plain sleep for a few minutes, then the blanket comes up
        return "idle" if now - max(self.last_up, self.last_active) < NIGHT_SETTLE else "night"

    def meetings(self):
        try:
            with open(MEETINGS_FILE) as f:
                return json.load(f)
        except Exception:
            return []

    def next_meeting(self, now):
        live = [m for m in self.meetings() if m.get("start") and now < m["start"] + MEETING_HOLD]
        return min(live, key=lambda m: m["start"]) if live else None

    def mood_locked(self, now):
        mood = self._pick_mood_locked(now)
        if mood not in ("idle", "night"):
            self.last_up = now                  # night waits NIGHT_SETTLE after this
        return mood

    def _pick_mood_locked(self, now):
        self.counts_locked(now)                 # also drops forgotten sessions
        m = self.next_meeting(now)
        if m and 0 <= now - m["start"] < MEETING_ALERT_SECS and m["start"] not in self.meeting_dismissed:
            return "meeting"                    # it's time: this beats everything, briefly
        if now < self.celebrate_until:
            return "done"                       # a finish just happened: celebrate, then back to base
        base = self.base_locked(now)
        if self.napping and base != "alert":
            return "night"                      # told to sleep: until a touch or a move wakes it, or something needs you
        if base != "alert" and self.letters_locked(now):
            return "letter"                     # a VIP wrote: beats everything but "needs you"
        return base

    def mood(self):
        with self.lock:
            return self.mood_locked(time.time())

    # ---- talking to the board ----
    def update(self, force=False):
        with self.lock:
            now = time.time()
            m, c = self.mood_locked(now), self.counts_locked(now)
        if force or m != self.sent_mood:
            if m == "night" and self.sent_mood not in (None, "night"):
                night = time.strftime("%Y-%m-%d", time.localtime(now - NIGHT_END * 3600))
                if self.goodnight_night != night:        # once a night, however often it dozes off
                    self.goodnight_night = night
                    self.sound("goodnight")
            if self.dev.send("s " + m):
                self.sent_mood = m
        colour = self.colour(now)
        if force or colour != self.sent_colour:
            if self.dev.send("c " + colour):
                self.sent_colour = colour
        # corner extras on the display: things working / waiting / finished-but-unseen
        overlay = f"o {c['working']} {c['alert']} {c['unseen']}"
        if force or overlay != self.sent_overlay:
            if self.dev.send(overlay):
                self.sent_overlay = overlay
        self.stream_state()

    def usage_frac(self, now):
        fr = [w["pct"] / 100 for w in self.usage.values() if w.get("pct") is not None
              and ((w.get("resets") and now < w["resets"]) or (not w.get("resets") and now - w["t"] < 12 * 3600))]
        return max(fr) if fr else None

    def colour(self, now):
        """Meeting countdown beats the usage gauge, which beats plain Tangerine."""
        base = DEFAULT_COLOUR
        frac = self.usage_frac(now)
        if frac is not None:
            base = usage_colour(round(frac * 50) / 50)      # 2% steps: no flicker
        m = self.next_meeting(now)
        if m:
            until = m["start"] - now
            if until <= 0:
                return MEETING_COLOUR
            if until < MEETING_LEAD:
                return meeting_blend(base, round((1 - until / MEETING_LEAD) * 40) / 40)
        return base

    def set_usage(self, rl, source="statusline", account=PERSONAL):
        """Usage readings from the Claude Code status line, or the Claude app's usage ring. Each account
        has its own limits (keys "five_hour", "work:five_hour", ...); the colour follows the busiest."""
        changed = False
        with self.lock:
            for window in ("five_hour", "seven_day"):
                key = window if account == PERSONAL else f"{account}:{window}"
                w = rl.get(window) if isinstance(rl, dict) else None
                pct = number(w.get("used_percentage")) if isinstance(w, dict) else None
                if pct is not None:
                    old = self.usage.get(key, {})
                    resets = number(w.get("resets_at")) or (old.get("resets") if source == "app" else None)
                    new = {"pct": max(0.0, min(100.0, pct)), "resets": resets, "t": time.time(), "source": source}
                    changed |= old.get("pct") != new["pct"]
                    self.usage[key] = new
        if changed:
            log.info("usage %s", {k: round(v["pct"]) for k, v in self.usage.items()})
        self.update()
        with self.lock:
            frac = self.usage_frac(time.time())
        battery = None if frac is None else round(1 - frac, 2)     # its battery is the usage left
        if battery is not None and battery != self.told_battery and self.react("usage", battery=battery) is not None:
            self.told_battery = battery

    # ---- the panel in VS Code (tools/vscode): a stream, the board's answers, the settings ----
    def streaming(self):
        return bool(self.listeners)

    def listen(self):
        """A stream for one panel: a queue of (kind, data), its first item the state now."""
        q = queue.Queue(maxsize=500)
        with self.lock:
            self.listeners.append(q)
            while len(self.listeners) > LISTENERS:
                self.listeners.pop(0).put(None)                  # (the oldest is told to end)
        q.put(("state", self.panel_state()))
        return q

    def unlisten(self, q):
        with self.lock:
            if q in self.listeners:
                self.listeners.remove(q)
            last = not self.listeners
        if last:                                                 # nobody reads the readouts now: the board stops saying them
            for kind, on in list(self.readouts.items()):
                if on and self.dev.send(("M" if kind == "turns" else "D") + " 0", quiet=True):
                    self.readouts[kind] = False

    def push(self, kind, data):
        with self.lock:
            qs = list(self.listeners)
        for q in qs:
            try: q.put_nowait((kind, data))
            except queue.Full: pass                              # (a panel too slow to read misses this one)

    def sent_line(self, cmd):
        """A line sent to the board, passed to the panels' replicas when it changes what the board shows: a mood, an
        act, the corner marks, its colour, the heartbeat. The clock's own commands are followed by the board's answer."""
        if re.fullmatch(r"[seoch] [^\n]{1,80}", cmd):
            self.push("replica", cmd)

    def panel_state(self, now=None):
        """What the panel shows of Sage: no session's folder, no letter's sender, nothing but kinds and counts."""
        now = now or time.time()
        with self.lock:
            mood, counts, frac = self.mood_locked(now), self.counts_locked(now), self.usage_frac(now)
            playing = self.playing if self.playing and now < self.playing["since"] + self.playing["length"] + 1 else None
            state = {"mood": mood, "sent": self.sent_mood, "counts": counts, "device": bool(self.dev.connected), "link": getattr(self.dev, "link", None),
                     "napping": self.napping, "battery": None if frac is None else round(1 - frac, 3), "playing": playing, "clock": self.clock,
                     "board": {"seen_at": round(self.seen_at, 1), "wifi": self.wifi}, "decisions": list(self.decisions), "readouts": dict(self.readouts)}
        state["mind"] = None if not self.mind and not self.mind_factory else {"ready": self.mind_up(), "acts": getattr(self.mind, "acts", 0), "off": self.mind_off}
        state["settings"], state["board_first"] = self.settings(), dict(BOARD_FIRST)
        return state

    def stream_state(self):
        """The state to every panel, when it has changed (the time the board was last seen alone is no change)."""
        if not self.listeners:
            return
        state = self.panel_state()
        key = json.dumps({**state, "board": {**state["board"], "seen_at": 0}}, sort_keys=True)
        if key != self.state_streamed:
            self.state_streamed = key
            self.push("state", state)

    def answered(self, text):
        """An answer of the board's ("ok ..."): a board command waiting for it, the clock and the Wi-Fi it reports."""
        with self.lock:
            for w in self.waiters:
                if w["line"] is None and text.startswith(w["prefix"]):
                    w["line"] = text
                    w["done"].set()
                    break
        m = re.search(r"\bthreshold=(\d+(?:\.\d+)?)g\b", text)       # ("i" and "T" both say it)
        if m:
            with self.lock:
                self.tap_g = round(float(m.group(1)), 2)
            return self.stream_state()
        m = re.match(r"ok clock=(on|off|idle) look=([abc]) idle=(\d+) time=(\d\d:\d\d|--:--)", text)
        if m:
            with self.lock:
                was = (self.clock or {}).get("state")
                self.clock = {"state": m.group(1), "look": m.group(2), "idle": int(m.group(3)), "time": m.group(4)}
            if was != m.group(1):
                self.push("replica", "C off" if m.group(1) == "off" else "C on")
            return self.stream_state()
        m = re.match(r"ok wifi=(\w+) .*?rssi=(-?\d+)", text)
        if m:
            with self.lock:
                self.wifi = {"rssi": int(m.group(2))} if m.group(1) == "connected" else None   # (its network's name stays out)
            return self.stream_state()
        return None

    def board_command(self, cmd):
        """One of BOARD_COMMANDS sent to the board, waiting for its answer: (200, the board's line), (400, why) for any
        other command, (503, why) with no board, (504, why) when it doesn't answer in time. One at a time."""
        cmd = cmd.strip()
        prefix = next((pre for pattern, pre in BOARD_COMMANDS if re.fullmatch(pattern, cmd)), None)
        if not prefix:
            return 400, "not a command the panel may send"
        w = {"prefix": prefix, "line": None, "done": threading.Event()}
        with self.board_lock:
            with self.lock:
                self.waiters.append(w)
            try:
                if not self.dev.send(cmd):
                    return 503, "the board is not connected"
                if not w["done"].wait(self.board_wait):
                    return 504, "the board did not answer"
            finally:
                with self.lock:
                    self.waiters.remove(w)
        if cmd[0] in "MD":
            self.readouts["turns" if cmd[0] == "M" else "frames"] = cmd.endswith("1")
        self.stream_state()
        return 200, w["line"]

    def wake(self):
        """Awake now (POST /wake): the nap over, as a touch ends it."""
        with self.lock:
            was, self.napping = self.napping, False
        log.info("wake: %s", "awake" if was else "it was awake")
        self.update()
        self.stream_state()

    def settings(self):
        """The panel's settings as they are: the board's from what the board last said (the clock's from an "ok clock="
        answer, the tap's from "i" or "T"), None until it has said them, never what config.json asks of it; the
        bridge's own (the mind, Slack's hold) from the bridge."""
        clock = self.clock or {}
        return {"clock_look": clock.get("look"), "clock_idle": clock.get("idle"), "tap_g": self.tap_g,
                "mind": not self.mind_off, "slack_vip_minutes": int(round(self.letter_hold() / 60))}

    def set_settings(self, patch):
        """Settings from the panel (POST /settings), only those of SETTINGS and only right values: kept in config.json,
        given to the board (the clock's look and minutes, the tap sensitivity) and the mind switched. (code, answer)."""
        if not isinstance(patch, dict) or not patch or not set(patch) <= set(SETTINGS):
            return 400, "only " + ", ".join(SETTINGS)
        for k, v in patch.items():
            if not SETTINGS[k](v):
                return 400, f"{k} can't be that"
        cfg = read_config_whole()
        if cfg is None:
            return 500, "config.json can't be read: fix it first, nothing was changed"
        for k, v in patch.items():
            cfg["mind_off" if k == "mind" else k] = (not v) if k == "mind" else round(float(v), 2) if k == "tap_g" else v
        write_private(CONFIG_FILE, json.dumps(cfg, indent=2) + "\n")
        log.info("settings: %s changed", ", ".join(sorted(patch)))       # (the names only)
        if "mind" in patch:
            self.switch_mind(patch["mind"])
        self.board_settings(only=set(patch), wait=True)        # (so the answer says what the board took)
        self.stream_state()
        return 200, self.settings()

    def board_settings(self, only=None, wait=False):
        """The board's settings the bridge keeps (the clock's look and minutes, the tap sensitivity), given to it: all
        when it connects, or those just changed, then waiting for each answer (what the board took is what it says)."""
        cfg, sends = read_config(), []
        if cfg.get("clock_look") in ("a", "b", "c") and (only is None or "clock_look" in only):
            sends.append(f"C {cfg['clock_look']}")
        if type(cfg.get("clock_idle")) is int and 0 <= cfg["clock_idle"] <= 240 and (only is None or "clock_idle" in only):
            sends.append(f"C idle {cfg['clock_idle']}")
        if type(cfg.get("tap_g")) in (int, float) and 0.06 <= cfg["tap_g"] <= 3.99 and (only is None or "tap_g" in only):
            sends.append(f"T {cfg['tap_g']:.2f}")
        for cmd in sends:
            if wait and self.dev.connected:
                self.board_command(cmd)
            else:
                self.dev.send(cmd)

    def switch_mind(self, on):
        """Sage's mind on or off, now: off, stopped and not started again; on, started (made, if there was none)."""
        self.mind_off = not on
        if not on:
            if self.mind:
                self.mind.stop()
            log.info("mind: switched off")
            return
        if self.mind is None and self.mind_factory:
            self.mind = self.mind_factory()
        elif self.mind and self.mind.proc is None:
            self.mind.retry_at, self.mind.wait = 0.0, MIND_RETRY[0]
            self.mind.start()
        log.info("mind: switched on")

    def resend(self):
        self.sent_mood = self.sent_overlay = self.sent_colour = None
        self.clips_sent = {}                            # it may have restarted, and clips don't survive that
        self.last_beat = 0.0                            # and tell it the time straight away
        if time.time() - self.woke_at > 60:            # board plugged in or restarted
            self.woke_at = time.time()
            self.sound("waking_up")
        self.update()
        self.board_settings()                           # (the ones the bridge keeps for it: a board forgets the tap's)
        self.dev.send("i", quiet=True)                  # and what it has: its answer says its tap threshold

    def sound_tick(self, now):
        """Sounds that come from time passing rather than from a hook."""
        play = []
        with self.lock:
            for s in self.sessions.values():                 # one nudge per unanswered request
                if s["state"] == "alert" and not s.get("nagged") and now - s["t"] >= STILL_WAITING_AFTER \
                        and self._effective(s, now) == "alert":
                    s["nagged"] = True
                    play.append("still_waiting")
            base = self.base_locked(now)
            if base == "working":
                self.working_since = self.working_since or now
                if now - self.working_since >= LONG_JOB_AFTER and not self.long_played:
                    self.long_played = True
                    play.append("long_job")
            else:
                self.working_since, self.long_played = None, False
            if now >= self.next_fidget:
                self.next_fidget = now + random.uniform(*FIDGET_EVERY)
                if base == "idle" and now - self.last_active < 30 * 60:   # only if you're around
                    play.append("fidget")
        for moment in dict.fromkeys(play):
            self.sound(moment)

    def event(self, name):
        # an event plays in its home mood (Sage's all start from idle); the board walks
        # there by itself, so re-assert our mood once it has finished
        self.next_idle = time.time() + random.uniform(*IDLE_EVERY)      # whatever it is, it counts as its thing for this minute
        if self.dev.send("e " + name):
            self.resync_at = time.time() + 8
            self.playing = {"act": name, "since": round(time.time(), 1), "length": round(self.lengths.get(name, 4.0), 2)}
            self.stream_state()
            return True
        return False

    def mind_up(self):
        return bool(self.mind and self.mind.ready and not self.mind_off)

    def holds(self, act):
        """Does the art hold this act? Yes when the art is not known: the board then answers for it."""
        return self.acts is None or act in self.acts

    def react(self, signal, mood=None, source=None, **context):
        """Tell Sage's mind what happened and play the act it chooses (an act in the art, so nothing goes over Wi-Fi).
        The act, "" when it chose none, or None when there is no mind to ask: the caller then does what it did before."""
        if not self.mind_up():
            return None
        if signal not in MIND_SIGNALS:                  # not in the contract (mind/README.md): a bug here
            log.info("mind: %s is not a signal of mind/README.md", signal)
            return None
        d = self.mind.ask(signal, mood=mood or self.mood(), **context)
        if d is None:
            return None
        act, why = d.get("play") or "", d.get("why") or ""
        if act and not re.fullmatch(r"[a-z0-9_]{1,40}", act):
            act, why = "", "not an act's name"
        if act:
            log.info("mind: %s -> %s (%s)", signal, act, why)
            # (for the panel: the kind of thing, the act and where it came from; the why's first words are the
            # reaction's own, never anything of the author's)
            d = {"t": round(time.time(), 1), "signal": signal, "what": why.split(";")[0][:80], "act": act,
                 "source": source or ("touch" if signal in ("tap", "spun", "moved", "shake") else "idle" if signal in ("idle", "busy") else "claude")}
            with self.lock:
                self.decisions = self.decisions[-(DECISIONS - 1):] + [d]
            self.push("decision", d)
            self.event(act)
        elif signal != "work" and self.mind_said.get(signal) != why:     # (the work signal's change every second)
            log.info("mind: %s -> nothing (%s)", signal, why)
        self.mind_said[signal] = "" if act else why
        return act

    def play(self, name):
        """An act asked for from the computer (POST /play), played as the mind's are: one the art holds, "tap" or
        "fidget" for the board to choose one, or a clip in CLIPS_DIR, sent to the board first if it does not have it.
        None if there is no such act, otherwise whether the board got it."""
        name = name.strip().lower()
        if name not in BOARD_PICKS and name not in (self.acts or ()):
            if name not in clip_names():
                return None
            if not self.send_clip(name):
                return False
        log.info("play: %s", name)
        return self.event(name)

    def playable(self):
        return [*BOARD_PICKS, *(self.acts or ()), *clip_names()]

    def idle_tick(self, now):
        """What comes from time passing: you've kept it waiting, or it is idle (about once a minute)."""
        with self.lock:
            waiting = any(s["state"] == "alert" and now - s["t"] >= 60 and self._effective(s, now) == "alert" for s in self.sessions.values())
            around = now - self.last_active < 30 * 60
        if waiting:
            if self.mind_up() and now >= self.next_wait_ask:
                self.next_wait_ask = now + WAIT_ASK
                self.react("waiting")
            return
        # working: one act about every minute or two, fewer with you away
        with self.lock:
            busy = self.mood_locked(now) == "working"
            due = busy and now >= self.next_busy
            if due or not busy:
                self.next_busy = now + random.uniform(*(BUSY_EVERY if around else BUSY_AWAY_EVERY))
        if busy:
            # with you around, the mind is told what kind of work it is every second and plays an act for it when Sage is
            # free; with you away, it is told only that work goes on, now and then, and it nods off
            if around and self.mind_up():
                if now >= self.next_work:
                    self.next_work = now + WORK_EVERY
                    with self.lock:
                        kind, agents = self.work_now_locked(now), len(self.agents)
                    if kind:
                        self.react("work", kind=kind, agents=agents)
                return
            if due and self.react("busy", around=around) is None:
                self.event("fidget")
            return
        # idle: one act about every minute, counted from the last one
        with self.lock:
            idle = self.mood_locked(now) == "idle"
            if not idle:
                self.next_idle = now + random.uniform(*IDLE_EVERY)
            if not idle or now < self.next_idle:
                return
            self.next_idle = now + random.uniform(*IDLE_EVERY)
        if self.react("idle", around=around, late=night_hour(time.localtime(now).tm_hour)) is None:
            log.info("idle: a fidget of the board's choice")      # no mind: one of the art's fidgets
            self.event("fidget")

    def send_clip(self, name, tap=False):
        """Give the board a clip over Wi-Fi (it keeps clips in RAM, so again after it restarts or the file changes)."""
        path = os.path.join(CLIPS_DIR, name + ".clip")
        stamp = os.path.getmtime(path)
        if self.clips_sent.get(name) == stamp:
            return True
        cfg = read_config()
        try:
            if getattr(self.dev, "emulator", None):    # the emulator's page takes it as the board's POST /clip would
                with open(path, "rb") as f:
                    data = f.read()
                t0 = time.time()
                self.dev.emulator.post_clip(name, data, tap)
            else:
                import socket, urllib.request
                ip = socket.getaddrinfo(cfg.get("board_host") or "sage.local", 80, socket.AF_INET, socket.SOCK_STREAM)[0][4][0]
                with open(path, "rb") as f:
                    data = f.read()
                req = urllib.request.Request(f"http://{ip}/clip", data=data, method="POST", headers={
                    "X-Sage-Token": cfg.get("board_token", ""), "X-Sage-Size": str(len(data)), "X-Sage-Name": name,
                    "X-Sage-Tap": "1" if tap else "0", "Content-Type": "application/octet-stream"})
                t0 = time.time()
                urllib.request.urlopen(req, timeout=20).read()
        except Exception as e:
            detail = e.read().decode(errors="replace").strip() if hasattr(e, "read") else str(e)
            log.info("clip %s not sent: %s", name, detail)
            return False
        self.clips_sent[name] = stamp
        log.info("clip %s sent: %d bytes in %.1f s", name, len(data), time.time() - t0)
        return True

    def _tick(self):
        # Nothing in here may kill this loop: it drives the board, the heartbeat and saving. (If it
        # did die anyway, the heartbeat would stop and the board would show it is on its own.)
        while True:
            time.sleep(1)
            try: self.tick(time.time())
            except Exception: log.exception("tick failed")

    def tick(self, now):
        if self.mind and not self.mind_off:
            self.mind.keep_alive()
        if self.dev.connected:
            self.seen_at = now
            if getattr(self.dev, "link", None) == "wifi" and now >= self.next_wifi:   # its signal, now and then, for the panel
                self.next_wifi = now + 60
                self.dev.send("W", quiet=True)
        if self.resync_at and now > self.resync_at:
            self.resync_at = 0; self.update(force=True)
        else:
            self.update()
        if now - self.last_beat >= HEARTBEAT_EVERY:
            lt = time.localtime(now)
            if self.dev.send(f"h {lt.tm_hour * 3600 + lt.tm_min * 60 + lt.tm_sec}", quiet=True):
                self.last_beat = now
        try: self.sound_tick(now)
        except Exception: log.exception("sound tick failed")
        try: self.idle_tick(now)
        except Exception: log.exception("idle tick failed")
        try: self.save_state()
        except Exception: log.exception("saving %s failed", STATE_FILE)

    def status(self):
        with self.lock:
            now = time.time()
            app = getattr(self, "app", None)
            return {"mood": self.mood_locked(now), "sent": self.sent_mood, "counts": self.counts_locked(now), "device": self.dev.connected, "link": getattr(self.dev, "link", None),
                    "mind": None if not self.mind else {"ready": self.mind.ready, "acts": self.mind.acts},
                    "colour": self.colour(now), "usage": self.usage,
                    "sound": bool(self.sounds.settings().get("enabled")),
                    "next_meeting": self.next_meeting(now),
                    "focus": {"claude_in_front": self.focus.front, "account": getattr(self.focus, "account", None), "code_session": (self.focus.code_session or "")[:8],
                              "app_pages": sorted(getattr(getattr(self, "app", None), "visible", []))},
                    "app_watcher": None if not app or not app.seen else {"trusted": app.trusted, "last_report_s": int(now - app.seen)},
                    "slack": {"letters": {v.get("from"): int(now - v["since"]) for v in self.letters_locked(now).values()},
                              "watch": getattr(getattr(self, "slack", None), "status", None)},
                    "sessions": {(k if k.startswith("app:") else k[:8]): {"state": v["state"], "age_s": int(now - v["t"]), "cwd": v["cwd"],
                                                                          "account": v.get("account", PERSONAL)} for k, v in self.sessions.items()}}


class AppPages:
    """Chat and Cowork state from the deskbuddy-appwatch helper (tools/appwatch), which reports raw
    labels read from the Claude app's accessibility tree. The rules for turning those labels into
    moods live here, so they can be tuned without rebuilding (and re-permitting) the helper.

    Each conversation becomes a session "app:<name>" ("app:work:<name>" in the work account's copy).
    Sidebar status badges cover conversations that aren't on screen; a page that leaves the screen
    while working gets a short expiry.

    The helper reports {"trusted", "copies": [{"account", "pages", "sidebar", "tabs", "labels"}, ...]},
    one entry per running copy of the app. (An older helper sent one copy's fields at the top level:
    that's read as the personal copy.) A copy that stops being reported (quit) counts as empty."""

    APP_STALE = 3 * 60
    # Claude's own "Stop response" button. Not a bare "Stop": web pages open in the app (a page with its
    # own Stop button for audio, say) would otherwise look like a chat responding.
    STOP_BTN = re.compile(r"^stop (response|generating)$", re.I)
    NEEDS_BTN = re.compile(r"\b(allow|approve|deny|don.?t allow|reject|decline)\b", re.I)
    WORK_STATUS = re.compile(r"^(claude is (responding|thinking)|running a command.*|working…?|running|thinking|responding)$", re.I)
    USAGE_LABEL = re.compile(r"^usage:\s*(.+?):\s*(\d+(?:\.\d+)?)\s*%", re.I)
    TAB_NEEDS = re.compile(r"awaiting|needs you|needs your", re.I)
    TAB_WORK = re.compile(r"working|running|responding|thinking", re.I)
    NEEDS_TEXT = re.compile(r"asking a question|awaiting (answer|approval|permission|response)|needs (approval|permission|an answer)|approval needed|waiting for (your )?(approval|answer|permission)", re.I)

    def __init__(self, buddy):
        self.buddy, self.trusted, self.seen = buddy, None, 0.0
        self.last, self.tabs, self.on_screen = {}, {}, {}   # per account: page states, mode tabs, names on screen

    @property
    def visible(self):
        """Conversations on screen in any copy, as their session names without "app:"."""
        return {n for names in self.on_screen.values() for n in names}

    def showing(self, key, front_account=None):
        """Is conversation `key` (a session id without "app:") on screen in the copy that's in front?
        With front_account None (not known) any copy counts."""
        return any(key in names and front_account in (None, acct) for acct, names in self.on_screen.items())

    @staticmethod
    def name(title):
        return (title[:-len(" - Claude")] if title.endswith(" - Claude") else title) or "Claude"

    def snapshot(self, snap):
        self.seen = time.time()
        if snap.get("trusted") != self.trusted:
            self.trusted = snap.get("trusted")
            log.info("app watcher %s", "has Accessibility permission" if self.trusted else "is waiting for Accessibility permission")
        copies = snap.get("copies")
        if copies is None:                          # an older helper: one copy, at the top level
            copies = [dict(snap, account=PERSONAL)]
        by = {}
        for c in copies:
            if isinstance(c, dict):
                by[(c.get("account") or PERSONAL).lower()] = c
        for acct in sorted(set(by) | set(self.last)):
            self.copy(acct, by.get(acct, {}))

    def copy(self, acct, snap):
        """One copy of the app (one account)."""
        prefix = "" if acct == PERSONAL else acct + ":"
        last = self.last.setdefault(acct, {})
        tabs = snap.get("tabs") or []
        if tabs != self.tabs.get(acct, []):        # logged to learn what the mode tabs announce
            self.tabs[acct] = tabs
            log.info("app tabs%s: %s", "" if acct == PERSONAL else " (%s)" % acct, " | ".join(tabs))
        self.on_screen[acct] = {prefix + self.name(t) for t in (snap.get("pages") or {})}
        # usage ring in the app, e.g. "Usage: Weekly · all models: 25%, Resets Mon 8:00 AM"
        for lab in snap.get("labels") or []:
            m = self.USAGE_LABEL.match(lab)
            if m:
                key = "seven_day" if re.search(r"week", m.group(1), re.I) else "five_hour"
                self.buddy.set_usage({key: {"used_percentage": float(m.group(2)), "resets_at": None}}, source="app", account=acct)
        states = {}
        def bump(name, st):
            rank = {"working": 1, "alert": 2}
            if rank[st] > rank.get(states.get(name), 0):
                states[name] = st
        for title, pg in (snap.get("pages") or {}).items():
            n = self.name(title)
            states.setdefault(n, None)
            if any(self.NEEDS_BTN.search(b) for b in pg.get("buttons", [])) or any(self.NEEDS_TEXT.search(m) for m in pg.get("markers", [])):
                bump(n, "alert")
            if any(self.STOP_BTN.match(b) for b in pg.get("buttons", [])) or any(self.WORK_STATUS.match(x) for x in pg.get("statuses", [])):
                bump(n, "working")
        # Section tabs announce sections you're not looking at, e.g. "Claude, awaiting your input"
        # while you're in Code: that's what covers Chat and Cowork in the background. (The Code tab
        # is ignored: hooks already cover Code, with more detail.)
        for t in snap.get("tabs") or []:
            sec, sep, st = t.partition(",")
            if not sep or sec.strip().lower() in ("code", ""): continue
            n = "section " + sec.strip()
            if self.NEEDS_TEXT.search(st) or self.TAB_NEEDS.search(st): bump(n, "alert")
            elif self.WORK_STATUS.match(st.strip()) or self.TAB_WORK.search(st): bump(n, "working")
        for r in snap.get("sidebar") or []:
            n = r.get("row") or "Claude"
            st = r.get("status", "")
            states.setdefault(n, None)
            if self.NEEDS_TEXT.search(st): bump(n, "alert")
            elif self.WORK_STATUS.match(st): bump(n, "working")
        for n, state in states.items():
            prev = last.get(n)
            if state != prev:
                if state:
                    self.buddy.external("app:" + prefix + n, state, account=acct)
                elif prev in ("working", "alert"):
                    self.buddy.external("app:" + prefix + n, "done", account=acct)
                last[n] = state
        for n in [x for x in last if x not in states]:    # no longer on screen or in the sidebar
            # A conversation that still needs you keeps its sidebar badge, so if it vanished
            # entirely it was answered elsewhere, closed or deleted: drop it. Work in progress
            # we simply can't see any more gets a short grace period instead.
            if last[n] == "working":
                self.buddy.external("app:" + prefix + n, "working", stale=self.APP_STALE, account=acct)
            else:
                self.buddy.forget("app:" + prefix + n)
            del last[n]


class SlackError(Exception):
    pass


class SlackWatch:
    """Slack, read with your own user token (a private "Desk status" app with read-only user scopes:
    im:read im:history mpim:read mpim:history users:read search:read). Every SLACK_EVERY seconds:

      VIPs ("slack_vips" in config.json, names as Slack shows them): their 1:1 DMs are checked for
      unread messages. One you haven't read -> the letter mood until Slack no longer counts it
      unread (read it anywhere, phone included) or the hold time passes. A newer message re-arms it.
      Everyone else: a search for messages sent to you (DMs and group DMs) and messages that @-mention
      you by name. New ones, unless yours or a bot's, are noticed once a poll (Buddy.slack_message).

    Channel traffic that doesn't tag you never comes back from those searches, so it's never seen.
    The token is only ever sent to slack.com in a header; it and message text are never logged.
    The config is re-read every poll: add a token or VIP and it's picked up within SLACK_EVERY."""

    USERS_EVERY, IMS_EVERY = 3600, 600
    DM_QUERY, MENTION_QUERY = "to:me", "<@{me}>"

    def __init__(self, buddy, api=None, start=True):
        self.buddy, self.call = buddy, api or self._api
        self.token, self.me, self.users, self.users_at, self.ims, self.ims_at = None, None, {}, 0.0, {}, 0.0
        self.seen = time.time()                        # newest message (Slack ts) already reacted to
        self.unread_once = {}                          # VIP DM -> ts seen unread once while Slack was in front
        self.status, self.backoff, self.last_err = "off", 0.0, None
        if start:
            threading.Thread(target=self._run, daemon=True).start()

    def _api(self, method, **params):
        import urllib.error, urllib.parse, urllib.request
        req = urllib.request.Request("https://slack.com/api/" + method + "?" + urllib.parse.urlencode(params),
                                     headers={"Authorization": "Bearer " + self.token})
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                body = json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                raise SlackError("ratelimited, retry after %s" % e.headers.get("Retry-After", "?"))
            raise SlackError("HTTP %d" % e.code)
        if not body.get("ok"):
            raise SlackError(body.get("error", "unknown") + (" (needs %s)" % body["needed"] if body.get("needed") else ""))
        return body

    def _run(self):
        while True:
            time.sleep(SLACK_EVERY)
            if time.time() < self.backoff:
                continue
            try:
                self.poll(time.time())
            except SlackError as e:
                self._fail(str(e))
            except Exception as e:                      # never kill the loop (and never log the token)
                self._fail(type(e).__name__ + ": " + str(e).replace(self.token or "\0", "<token>"))

    def _fail(self, why):
        self.status = "error: " + why
        if why != self.last_err:
            log.info("slack: %s", why)
            self.last_err = why
        # a bad token or a missing scope won't fix itself: wait for the config to change
        fatal = any(k in why for k in ("invalid_auth", "token_revoked", "account_inactive", "not_authed", "missing_scope", "not_allowed_token_type"))
        self.backoff = time.time() + (600 if fatal else 120 if "ratelimited" in why else 60)
        if fatal:
            self.me = None

    @staticmethod
    def slack_in_front():
        """Is Slack the app you're using right now? (Then a notice is just noise, and a VIP message you're
        reading as it lands shouldn't get the whole letter routine.)"""
        try:
            asn = subprocess.run(["lsappinfo", "front"], capture_output=True, text=True, timeout=2).stdout.strip()
            out = subprocess.run(["lsappinfo", "info", "-only", "bundleID", asn], capture_output=True, text=True, timeout=2).stdout
            return "com.tinyspeck.slackmacgap" in out
        except Exception:
            return False

    def name(self, uid):
        u = self.users.get(uid) or {}
        return u.get("name") or uid or "?"

    def poll(self, now):
        cfg = read_config()
        token = cfg.get("slack_token")
        if not token:
            self.status = "off (no slack_token in config.json)"
            return
        if token != self.token:
            self.token, self.me, self.users_at, self.ims_at, self.backoff = token, None, 0.0, 0.0, 0.0
        if not self.me:
            self.me = self.call("auth.test")["user_id"]
            log.info("slack: connected")
        vip_names = {str(n).strip().lower() for n in cfg.get("slack_vips") or [] if str(n).strip()}
        if now - self.users_at > self.USERS_EVERY:
            self.load_users()
            self.users_at = now
        vips = {uid for uid, u in self.users.items() if vip_names & u["names"]}
        if now - self.ims_at > self.IMS_EVERY:
            self.load_ims()
            self.ims_at = now
        front = self.slack_in_front()
        self.check_vips(vips, front)
        self.check_new(vips, now, front)
        self.status = "ok, %d VIP(s) found of %d named" % (len(vips), len(vip_names))
        self.last_err = None

    def load_users(self):
        users, cursor = {}, None
        for _ in range(50):                             # 200 a page; a big workspace still fits
            r = self.call("users.list", limit=200, **({"cursor": cursor} if cursor else {}))
            for m in r.get("members") or []:
                p = m.get("profile") or {}
                names = {x.strip().lower() for x in (m.get("real_name"), p.get("real_name"), p.get("display_name"), m.get("name")) if x and x.strip()}
                users[m["id"]] = {"names": names, "bot": bool(m.get("is_bot")) or m["id"] == "USLACKBOT",
                                  "name": p.get("display_name") or m.get("real_name") or m.get("name")}
            cursor = (r.get("response_metadata") or {}).get("next_cursor")
            if not cursor:
                break
        self.users = users

    def load_ims(self):
        ims, cursor = {}, None
        for _ in range(20):
            r = self.call("users.conversations", types="im", exclude_archived="true", limit=200, **({"cursor": cursor} if cursor else {}))
            for c in r.get("channels") or []:
                if c.get("user"):
                    ims[c["user"]] = c["id"]
            cursor = (r.get("response_metadata") or {}).get("next_cursor")
            if not cursor:
                break
        self.ims = ims

    def check_vips(self, vips, front=False):
        """A letter for each VIP DM with something unread; put away the ones you've read. With Slack in
        front it has to still be unread one poll later (you may be reading it as it arrives)."""
        watched = {self.ims[u]: u for u in vips if u in self.ims}
        for ch, uid in watched.items():
            info = self.call("conversations.info", channel=ch)["channel"]
            unread = info.get("unread_count_display")
            latest = (info.get("latest") or {}).get("ts")
            last_read = info.get("last_read") or "0"
            if unread is None:                          # no count given: is there a message after your read marker?
                msgs = self.call("conversations.history", channel=ch, oldest=last_read, limit=5).get("messages") or []
                mine = [m for m in msgs if m.get("user") == uid]
                unread, latest = len(mine), (mine[0]["ts"] if mine else latest)
            ts = latest or last_read
            if unread and front and ch not in self.buddy.letters and self.unread_once.get(ch) != ts:
                self.unread_once[ch] = ts               # give you a poll to read it
            elif unread:
                self.unread_once.pop(ch, None)
                self.buddy.slack_letter(ch, self.name(uid), ts)
            else:
                self.unread_once.pop(ch, None)
                if ch in self.buddy.letters:
                    self.buddy.slack_read(ch)
        for ch in [c for c in self.buddy.letters if c not in watched]:
            self.buddy.slack_read(ch)                   # no longer a VIP (or the DM's gone)

    def check_new(self, vips, now, front=False):
        """New DMs and @-mentions since the last poll: one notice for the lot (VIP DMs have their letter)."""
        hits = []
        for kind, q in (("DM", self.DM_QUERY), ("mention", self.MENTION_QUERY.format(me=self.me))):
            r = self.call("search.messages", query=q, sort="timestamp", sort_dir="desc", count=20)
            for m in (r.get("messages") or {}).get("matches") or []:
                hits.append((kind, m))
        newest, message = self.seen, None
        for kind, m in hits:
            try: ts = float(m.get("ts") or 0)
            except ValueError: continue
            if ts <= self.seen:
                continue
            newest = max(newest, ts)
            uid, ch = m.get("user"), m.get("channel") or {}
            if not uid or uid == self.me or (self.users.get(uid) or {}).get("bot") or m.get("bot_id") or now - ts > MESSAGE_FRESH:
                continue
            if uid in vips and ch.get("is_im"):
                continue                                # a VIP's DM: that's the letter's job
            if ch.get("is_im") or ch.get("is_mpim"):
                kind = "DM"
            message = message or (kind, self.name(uid))
        self.seen = newest
        if message and front:
            log.info("slack: %s from %s, not noticed (you're in Slack)", message[0], message[1])
        elif message:
            self.buddy.slack_message(message[1], message[0])


buddy = None
EMULATOR_TYPES = {".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
                  ".js": "text/javascript; charset=utf-8"}


def emulator_policy(html):
    """The Content-Security-Policy the emulator's page is served with: its scripts only from the bridge itself (its
    inline import map by its hash), nothing it fetches from anywhere else, no plugin, no form, and no other page framing
    it. The page has the bridge's authority (it is this origin), so no script from elsewhere may ever run in it. Styles
    stay inline: they run no code."""
    hashes = " ".join("'sha256-%s'" % base64.b64encode(hashlib.sha256(m.encode()).digest()).decode()
                      for m in re.findall(r"<script type=\"importmap\">(.*?)</script>", html, re.S))
    return ("default-src 'self'; script-src 'self' %s; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
            "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" % hashes)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _reply(self, code, body=b"", ctype="text/plain", policy=None):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
        if policy:
            self.send_header("Content-Security-Policy", policy); self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers(); self.wfile.write(body)

    # ---- the emulator's page, its event stream and its answers (only when the bridge drives the emulator) ----
    def _emulator(self):
        """The Emulator, None when there is none (the request then goes on as before). Every request has passed _local()
        first, so only the page the bridge serves can use it, never another site's page."""
        return getattr(getattr(buddy, "dev", None), "emulator", None) or None

    def _event(self, kind, data, retry=None):
        msg = (f"retry: {retry}\n" if retry else "") + ("" if kind == "line" else f"event: {kind}\n") + f"data: {data}\n\n"
        self.wfile.write(msg.encode()); self.wfile.flush()

    def _gone(self):
        """Has the client of an event stream closed its end? It sends nothing after its request, so anything readable
        is its goodbye: a page that went is found within a second, without waiting for something to write to it."""
        try:
            readable, _, _ = select.select([self.connection], [], [], 0)
            return bool(readable) and not self.connection.recv(1, socket.MSG_PEEK)
        except OSError:
            return True

    def _events(self, hub):
        """The board's line protocol to the page, one Server-Sent Event per line, until the page goes or is replaced."""
        page, q = hub.attach()
        log.info("emulator page %d connected", page)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream"); self.send_header("Cache-Control", "no-cache"); self.end_headers()
        try:
            self._event("hello", json.dumps({"page": page}), retry=1000)
            quiet = 0
            while True:
                try:
                    item = q.get(timeout=1)
                except queue.Empty:
                    if self._gone():
                        break
                    quiet += 1
                    if quiet >= 15:                     # (and a comment now and then, for what sits between)
                        quiet = 0
                        self.wfile.write(b": still here\n\n"); self.wfile.flush()
                    continue
                if item is None:
                    self._event("replaced", "{}")
                    break
                self._event(*item)
        except OSError:
            pass
        finally:
            hub.detach(page)
            log.info("emulator page %d gone", page)

    def _emulator_get(self):
        hub = self._emulator()
        if hub is None:
            return False
        if hub:
            path = urlparse(self.path).path
            name = path[len("/emulator/"):] or "index.html"
            if path == "/emulator":
                self.send_response(301); self.send_header("Location", "/emulator/"); self.end_headers()
            elif path == "/emulator/events":
                self._events(hub)
            elif path == "/emulator/art.bin":
                try:
                    with open(hub.art, "rb") as f:
                        self._reply(200, f.read(), "application/octet-stream")
                except (OSError, TypeError):
                    self._reply(404, b"no art: start the bridge with --art")
            elif (re.fullmatch(r"[a-z0-9_-]+\.(html|mjs|css)", name) or name in VENDOR_FILES) and os.path.isfile(os.path.join(EMULATOR_DIR, name)):
                with open(os.path.join(EMULATOR_DIR, name), "rb") as f:
                    body = f.read()
                html = name.endswith(".html")
                self._reply(200, body, EMULATOR_TYPES[os.path.splitext(name)[1]], emulator_policy(body.decode()) if html else None)
            else:
                self._reply(404)
        return True

    def _hardware_get(self):
        """hardware/model.js for the emulator's Realistic mode, under the same rule as the emulator's own files."""
        hub = self._emulator()
        if hub is None:
            return False
        if hub:
            name = urlparse(self.path).path[len("/hardware/"):]
            if name in HARDWARE_FILES:
                with open(os.path.join(ROOT, "hardware", name), "rb") as f:
                    self._reply(200, f.read(), "text/javascript; charset=utf-8")
            else:
                self._reply(404)
        return True

    def _font_get(self):
        """The emulator's font from fonts/, under the same rule as the emulator's own files."""
        hub = self._emulator()
        if hub is None:
            return False
        if hub:
            name = urlparse(self.path).path[len("/fonts/"):]
            if name in FONT_FILES:
                with open(os.path.join(ROOT, "fonts", name), "rb") as f:
                    self._reply(200, f.read(), "font/woff2")
            else:
                self._reply(404)
        return True

    def _emulator_post(self, body):
        hub = self._emulator()
        if hub is None:
            return False
        if hub:
            u = urlparse(self.path); q = parse_qs(u.query)
            try:
                page, cid = int(q.get("page", ["0"])[0]), int(q.get("id", ["0"])[0])
            except ValueError:
                page = cid = 0
            if u.path == "/emulator/board":           # what the board said: as if read from its serial port
                self._reply(204 if hub.heard(page, body) else 409)
            elif u.path == "/emulator/clip":          # the board's answer to a clip
                self._reply(204 if hub.clip_answer(page, cid, body.decode(errors="replace")) else 409)
            else:
                self._reply(404)
        return True

    def _local(self):
        """Only this machine's own callers reach the bridge: a request to 127.0.0.1 or localhost on its port (so a
        rebound DNS name cannot), and from no web page but the bridge's own (a hook's curl sends no Origin; another
        site's page always does on a POST, so it cannot post hooks or commands in the background). A browser also marks
        what another site's page asks for, an image or a script included, with Sec-Fetch-Site: those are refused too.
        Checked before the body is read, so a refused request never has it read."""
        port = self.server.server_address[1]
        here = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        site = (self.headers.get("Sec-Fetch-Site") or "").lower()
        if self.headers.get("Host") in here and not (origin and origin.split("://", 1)[-1] not in here) and site not in ("cross-site", "same-site"):
            return True
        self.close_connection = True
        self._reply(403, b"the bridge answers only this machine's own callers")
        return False

    def _body(self):
        """The request's body, at most BODY_LONGEST bytes; None, answered, when it says a length it cannot have."""
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = -1
        if not 0 <= n <= BODY_LONGEST:
            self.close_connection = True                        # left unread: never parsed as another request
            self._reply(413 if n > BODY_LONGEST else 400, b"a body of at most 256 KB, with its Content-Length")
            return None
        return self.rfile.read(n)

    def do_POST(self):
        if not self._local():
            return
        body = self._body()
        if body is None:
            return
        if self.path.startswith("/emulator/") and self._emulator_post(body):
            return
        if self.path == "/hook":
            self._reply(204)                      # answer first so the hook never waits on us
            try: buddy.hook(json.loads(body or b"{}"))
            except Exception as e: log.info("bad hook payload: %s", e)
        elif self.path == "/editor":              # from the VS Code extension (tools/vscode): a kind, never more
            try: p = json.loads(body) if len(body) <= EDITOR_LONGEST else None
            except ValueError: p = None
            msg, why = editor_message(p)
            if msg is None:
                self._reply(400, why.encode() if p is not None else b"a short JSON object"); return
            self._reply(204)
            try: buddy.editor(msg)
            except Exception as e: log.info("editor message failed: %s", e)
        elif self.path == "/app":
            self._reply(204)
            try: buddy.app.snapshot(json.loads(body or b"{}"))
            except Exception as e: log.info("bad app snapshot: %s", e)
        elif self.path == "/usage":               # from tools/statusline.sh (status line JSON)
            self._reply(204)
            try:
                p = json.loads(body or b"{}") or {}
                buddy.set_usage(p.get("rate_limits"), account=account_of_config(p.get("transcript_path")))
            except Exception as e: log.info("bad usage payload: %s", e)
        elif self.path == "/calendar":            # re-read the calendar now
            buddy.calendar.refresh_now(); self._reply(200, b"refreshing")
        elif self.path == "/cmd":
            ok = buddy.dev.send(body.decode().strip()); self._reply(200 if ok else 503, b"ok" if ok else b"board not connected")
        elif self.path == "/wake":                # awake now, the nap over
            buddy.wake(); self._reply(200, b"ok")
        elif self.path == "/board":               # the panel's board commands (BOARD_COMMANDS), answered with the board's answer
            code, said = buddy.board_command(body.decode(errors="replace")[:40])
            self._reply(code, said.encode())
        elif self.path == "/settings":            # the panel's settings (SETTINGS), never a token, the calendar or a name
            try: patch = json.loads(body or b"null")
            except ValueError: patch = None
            code, said = buddy.set_settings(patch)
            if code == 200: self._reply(200, json.dumps(said).encode(), "application/json")
            else: self._reply(code, said.encode())
        elif self.path == "/nap":                 # asleep now, until a touch or a move wakes it
            buddy.nap(); self._reply(200, b"ok")
        elif self.path == "/play":                # an act by name (GET /play lists them)
            ok = buddy.play(body.decode())
            if ok is None: self._reply(404, b"no such act (GET /play lists them)")
            else: self._reply(200 if ok else 503, b"ok" if ok else b"couldn't reach the board (see bridge.log)")
        elif self.path == "/sound":               # on | off | toggle | play <moment>
            cmd = body.decode().strip().split()
            if cmd and cmd[0] in ("on", "off", "toggle"):
                on = buddy.sounds.set_enabled({"on": True, "off": False}.get(cmd[0], "toggle"))
                self._reply(200, b"on" if on else b"off")
            elif len(cmd) == 2 and cmd[0] == "play":            # a moment
                ok = buddy.sounds.play(cmd[1], force=True)
                self._reply(200 if ok else 404, b"ok" if ok else b"no such sound")
            else:
                self._reply(400, b"use: on | off | toggle | play <moment>")
        else:
            self._reply(404)

    def _stream(self):
        """Server-Sent Events for one panel until it goes: `event: <kind>` and one line of data each, a panel that went
        found within a second, and a comment every 15 s for what sits between."""
        q = buddy.listen()
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream"); self.send_header("Cache-Control", "no-cache"); self.end_headers()
            quiet = 0
            while True:
                try:
                    item = q.get(timeout=1)
                except queue.Empty:
                    if self._gone():
                        break
                    quiet += 1
                    if quiet >= 15:
                        quiet = 0
                        self.wfile.write(b": here\n\n"); self.wfile.flush()
                    continue
                if item is None:
                    break
                kind, data = item
                line = data if isinstance(data, str) else json.dumps(data)
                self.wfile.write(f"event: {kind}\ndata: {line}\n\n".encode()); self.wfile.flush()
        except OSError:
            pass                                   # (it went)
        finally:
            buddy.unlisten(q)

    def do_GET(self):
        if not self._local():
            return
        if self.path.startswith("/emulator") and self._emulator_get():
            return
        if self.path.startswith("/hardware/") and self._hardware_get():
            return
        if self.path.startswith("/fonts/") and self._font_get():
            return
        if self.path == "/status":
            self._reply(200, json.dumps(buddy.status(), indent=2).encode(), "application/json")
        elif self.path == "/sound":
            self._reply(200, json.dumps(buddy.sounds.settings(), indent=2).encode(), "application/json")
        elif self.path == "/play":
            self._reply(200, json.dumps(buddy.playable()).encode(), "application/json")
        elif self.path == "/events":              # the panel's stream: Sage's state, decisions, readouts, a replica's lines
            self._stream()
        elif self.path == "/settings":
            self._reply(200, json.dumps(buddy.settings()).encode(), "application/json")
        elif self.path == "/art":                 # the art the bridge plays, for the panel's replica of the board
            try:
                with open(buddy.art_path, "rb") as f:
                    self._reply(200, f.read(), "application/octet-stream")
            except (OSError, TypeError):
                self._reply(404, b"no art")
        else:
            self._reply(404)


if __name__ == "__main__":
    import argparse
    os.umask(0o077)                                       # what it and its children make here is the owner's alone
    try: os.chmod(HOME, 0o700)
    except OSError: pass
    ap = argparse.ArgumentParser(description="Desk Buddy bridge: Claude Code hooks to the board (see the top of this file).")
    ap.add_argument("--emulator", action="store_true", help='drive the web emulator (emulator/) instead of a board; also "emulator": true in config.json')
    ap.add_argument("--art", help='the art the board or the emulator plays, which Sage\'s mind and POST /play read its acts from (default: "art" in config.json, else firmware/data/sage.bin, else for the emulator the test card)')
    ap.add_argument("--port", type=int, default=HTTP_PORT, help="the HTTP port (default %(default)s, where the hooks post)")
    args = ap.parse_args()
    cfg, hub = read_config(), None
    emulating = args.emulator or cfg.get("emulator")
    if not emulating and serial is None:
        sys.exit("pyserial is missing (tools/install_bridge.sh installs it); without a board, run with --emulator")
    # the art the board plays (the installed config names the repository's), which the mind and POST /play read
    defaults = [os.path.join(ROOT, "firmware", "data", "sage.bin")] + ([os.path.join(EMULATOR_DIR, "testcard", "testcard.bin")] if emulating else [])
    art = args.art or cfg.get("art") or next((p for p in defaults if os.path.exists(p)), None)
    hub = Emulator(art) if emulating else None
    make_mind = lambda start=True: Mind(art=art, script=cfg["mind"] if isinstance(cfg.get("mind"), str) else MIND_SCRIPT, node=cfg.get("node"), start=start)
    # (switched off from the panel, "mind_off": made, not started, until it is switched on again)
    mind = None if cfg.get("mind") is False else make_mind(start=cfg.get("mind_off") is not True)
    buddy = Buddy(emulator=hub, mind=mind, art=art)
    buddy.mind_factory = make_mind
    buddy.app = AppPages(buddy)
    buddy.calendar = Calendar()
    buddy.slack = SlackWatch(buddy)
    log.info("desk-buddy bridge listening on 127.0.0.1:%d", args.port)
    if hub:
        log.info("emulator: http://127.0.0.1:%d/emulator/ plays %s", args.port, hub.art)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:                      # Ctrl+C in a terminal: a clean stop, not a traceback
        print("", file=sys.stderr)
        log.info("bridge stopped")
    finally:
        server.server_close()
        if mind:
            mind.stop()
