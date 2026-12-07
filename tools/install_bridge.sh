#!/bin/bash
# Install (or update) the Desk Buddy bridge and app watcher as macOS login items.
#   com.deskbuddy.bridge    Python bridge: Claude Code hooks + Chat/Cowork state -> Sage over USB or Wi-Fi
#   com.deskbuddy.appwatch  small native helper that reads the Claude app's accessibility tree
#                           (Chat and Cowork have no hooks). Only this helper needs Accessibility.
# Runtime lives in ~/.desk-buddy (outside iCloud, so it's never evicted):
#   venv/  bridge.py  bridge.log  config.json  Desk Sage.app  Watcher/Desk Sage.app (the app watcher)
# Sage's mind runs from this checkout, as it reads the website's code (design/site/) and the emulator's parser here:
# config.json is pointed at its mind/sage-mind.mjs, at the art the board plays (firmware/data/sage.bin) and at
# Node, since a login item's PATH has none. Without them (the checkout moved, no Node) the bridge carries on
# without the mind and says so in bridge.log; run this again from the checkout's new place.
# No sounds are installed: Sage's voice is not made yet (docs/ROADMAP.md, Phase 3), so the bridge is silent.
# The runtime is the owner's alone: the folder 0700 and every file in it 0600 (config.json holds tokens, the log and
# state.json what you work on), what is already there made so too, and the two login items run with umask 077.
# Uninstall: tools/install_bridge.sh --uninstall
# Without the app watcher (no Accessibility permission asked): tools/install_bridge.sh --no-appwatch
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RT="$HOME/.desk-buddy"
LABEL="com.deskbuddy.bridge"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
WLABEL="com.deskbuddy.appwatch"
WPLIST="$HOME/Library/LaunchAgents/$WLABEL.plist"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootout "gui/$(id -u)/$WLABEL" 2>/dev/null || true
APPWATCH=1
[ "${1:-}" = "--no-appwatch" ] && APPWATCH=0
if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$PLIST" "$WPLIST"
  echo "Bridge and app watcher removed (runtime left in $RT)."
  exit 0
fi

mkdir -p "$RT" "$HOME/Library/LaunchAgents"
chmod 700 "$RT"
chmod -R go-rwx "$RT"                   # what earlier installs, the bridge and tools/wifi_setup.py left readable
[ -x "$RT/venv/bin/python" ] || python3 -m venv "$RT/venv"
"$RT/venv/bin/pip" -q install --disable-pip-version-check --upgrade pip
"$RT/venv/bin/pip" -q install --disable-pip-version-check pyserial icalendar recurring-ical-events
cp "$ROOT/tools/buddy_bridge.py" "$RT/bridge.py"
# Sage's mind, its art and Node, in config.json (merged: nothing else in it is touched, and "mind": false stays)
NODE="$(command -v node || true)"
"$RT/venv/bin/python" -I - "$RT/config.json" "$ROOT" "$NODE" <<'PY'
import json, os, sys
path, root, node = sys.argv[1:4]
try:
    with open(path) as f:
        cfg = json.load(f)
except FileNotFoundError:
    cfg = {}
except ValueError as e:
    sys.exit(f"{path} is not JSON ({e}): fix it, then run this again")
if cfg.get("mind") is not False:
    cfg["mind"] = os.path.join(root, "mind", "sage-mind.mjs")
cfg["art"] = os.path.join(root, "firmware", "data", "sage.bin")
if node:
    cfg["node"] = node
fd = os.open(path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)     # it may hold tokens
os.fchmod(fd, 0o600)
with os.fdopen(fd, "w") as f:
    json.dump(cfg, f, indent=2)
    f.write("\n")
os.replace(path + ".tmp", path)
mind = cfg["mind"] if cfg.get("mind") is not False else 'off ("mind": false in config.json)'
print("Sage's mind:", mind)
print("The art:", cfg["art"] + ("" if os.path.exists(cfg["art"]) else " (not there yet: the mind starts without it)"))
print("Node:", cfg["node"] if cfg.get("node") else 'none on this PATH: the bridge looks where Homebrew and nvm put it, else name it as "node" in config.json')
PY
echo "No sounds: Sage's voice is not made yet, so the bridge is silent."

# A small app wraps the bridge, so macOS lists the login item as "Desk Sage" instead of "python"
APP="$RT/Desk Sage.app"
mkdir -p "$APP/Contents/MacOS"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Desk Sage</string>
  <key>CFBundleDisplayName</key><string>Desk Sage</string>
  <key>CFBundleIdentifier</key><string>$LABEL</string>
  <key>CFBundleExecutable</key><string>desk-sage</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF
printf '#!/bin/bash\nexec "%s/venv/bin/python" -u "%s/bridge.py"\n' "$RT" "$RT" > "$APP/Contents/MacOS/desk-sage"
chmod +x "$APP/Contents/MacOS/desk-sage"
codesign --force --sign - "$APP" 2>/dev/null || true   # ad hoc: a stable identity for the login item

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>AssociatedBundleIdentifiers</key><array><string>$LABEL</string></array>
  <key>ProgramArguments</key><array>
    <string>$APP/Contents/MacOS/desk-sage</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>$RT/bridge.out</string>
  <key>StandardErrorPath</key><string>$RT/bridge.out</string>
</dict></plist>
EOF
launchctl bootstrap "gui/$(id -u)" "$PLIST"

if [ "$APPWATCH" = 0 ]; then
  rm -f "$WPLIST"                       # not started at login either; its binary, if any, stays in the runtime
  sleep 3
  curl -s -m 2 http://127.0.0.1:47823/status && echo
  echo "Bridge running, without the app watcher (Chat and Cowork are not watched)."
  exit 0
fi

# Build the app watcher, inside a small app of its own named "Desk Sage" (as the bridge's is), so System Settings
# lists it under that name in Accessibility, with no Dock icon. macOS ties the permission to the signature: with
# a local signing certificate (LOCAL_SIGNING_DIR, holding signing.keychain-db, its password and the certificate's
# name in "identity"), every build keeps the permission; otherwise it's an ad hoc signature, which changes with
# every build, so the app is only rebuilt when the program changed (and you re-allow it in Accessibility).
# Either way it is signed with the hardened runtime: it holds Accessibility, and without it anything able to edit its
# login item could load a library into it (DYLD_INSERT_LIBRARIES) and act with that permission. (The first install
# with it changes an ad hoc signature once: re-allow Desk Sage in Accessibility then.)
WAPP="$RT/Watcher/Desk Sage.app"
WBIN="$WAPP/Contents/MacOS/desk-sage-watch"
mkdir -p "$WAPP/Contents/MacOS"
cat > "$WAPP/Contents/Info.plist.new" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Desk Sage</string>
  <key>CFBundleDisplayName</key><string>Desk Sage</string>
  <key>CFBundleIdentifier</key><string>$WLABEL</string>
  <key>CFBundleExecutable</key><string>desk-sage-watch</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF
NEW="$RT/desk-sage-watch.new"
swiftc -O -swift-version 5 "$ROOT/tools/appwatch/main.swift" -o "$NEW"
CHANGED=1
if cmp -s "$NEW" "$WBIN" && cmp -s "$WAPP/Contents/Info.plist.new" "$WAPP/Contents/Info.plist"; then CHANGED=0; fi
mv "$WAPP/Contents/Info.plist.new" "$WAPP/Contents/Info.plist"
SIGNING="${LOCAL_SIGNING_DIR:-}"
if [ -n "$SIGNING" ] && [ -f "$SIGNING/signing.keychain-db" ] && [ -f "$SIGNING/password" ] && [ -f "$SIGNING/identity" ]; then
  mv "$NEW" "$WBIN"
  KC="$SIGNING/signing.keychain-db"
  # unlocked through the Security framework, the password read from its file: never on a command line, where any
  # process could read it while the command runs
  "$RT/venv/bin/python" -I - "$KC" "$SIGNING/password" <<'PY'
import ctypes, sys
keychain, password_file = sys.argv[1], sys.argv[2]
sec = ctypes.CDLL("/System/Library/Frameworks/Security.framework/Security")
sec.SecKeychainOpen.argtypes = [ctypes.c_char_p, ctypes.POINTER(ctypes.c_void_p)]
sec.SecKeychainOpen.restype = ctypes.c_int32
sec.SecKeychainUnlock.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_bool]
sec.SecKeychainUnlock.restype = ctypes.c_int32
with open(password_file, "rb") as f:
    password = f.read().rstrip(b"\n")
kc = ctypes.c_void_p()
status = sec.SecKeychainOpen(keychain.encode(), ctypes.byref(kc))
if status == 0:
    status = sec.SecKeychainUnlock(kc, len(password), password, True)
sys.exit(f"could not unlock {keychain} (OSStatus {status})" if status else 0)
PY
  ID="$(security find-certificate -c "$(cat "$SIGNING/identity")" -Z "$KC" | awk '/SHA-1/ {print $NF}')"
  # codesign only finds an identity in a keychain on the search list: add it just while signing
  OLD_LIST=()
  while IFS= read -r k; do OLD_LIST+=("$k"); done < <(security list-keychains -d user | sed -E 's/^ *"(.*)"$/\1/')
  security list-keychains -d user -s "${OLD_LIST[@]}" "$KC"
  SIGNED=0; codesign --force --options runtime --sign "$ID" --identifier "$WLABEL" "$WAPP" && SIGNED=1
  security list-keychains -d user -s "${OLD_LIST[@]}"
  [ "$SIGNED" = 1 ] || { echo "signing the app watcher failed"; exit 1; }
elif [ "$CHANGED" = 1 ]; then
  mv "$NEW" "$WBIN"
  codesign --force --options runtime --sign - --identifier "$WLABEL" "$WAPP"
else
  rm -f "$NEW"
fi
# the watcher before it had an app of its own: its binary goes, and so does its line in Accessibility
if [ -f "$RT/deskbuddy-appwatch" ]; then
  rm -f "$RT/deskbuddy-appwatch"
  tccutil reset Accessibility "$WLABEL" >/dev/null 2>&1 || true
  tccutil reset Accessibility deskbuddy-appwatch >/dev/null 2>&1 || true
fi
cat > "$WPLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$WLABEL</string>
  <key>ProgramArguments</key><array><string>$WBIN</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>$RT/appwatch.out</string>
  <key>StandardErrorPath</key><string>$RT/appwatch.out</string>
</dict></plist>
EOF
launchctl bootstrap "gui/$(id -u)" "$WPLIST"

sleep 3
curl -s -m 2 http://127.0.0.1:47823/status && echo
echo "Bridge and app watcher running. If macOS asks, allow Desk Sage under"
echo "System Settings > Privacy & Security > Accessibility."
