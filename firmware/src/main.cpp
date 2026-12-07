// Desk Buddy's frame player, playing Sage.
// Plays the frames baked from design/sage.html (tools/export_frames.py -> data/sage.bin).
// Most frames are stored as drawing instructions and drawn here by vec.h, frames made of text as glyphs
// drawn by glyphs.h, and the rest as pixels; from version 7 most of them compressed, inflated by the ROM's tinfl
// through packed.h.
// The frames live in their own flash partition ("sage"), not in the program, so the art and the
// program can each be updated over Wi-Fi on their own (tools/ota.py; see "Updates" below).
// The previous Vec firmware lives in archive/vec_main.cpp.
//
// Moods loop (idle, working, alert, done, waiting, longhaul, night, ...: the art's names). Changing mood always
// plays the drawn transition; acts (events) play once and return to their mood. The only acts named here, each
// played only if the art holds it: the rain's (glyph_form, glyph_dissolve), hello, the offline answers to a touch
// (tap_dizzy, cam_wake, sulk) and balance, the poses a lean is drawn from.
//
// The clock (sheet 25; clock.h draws it): a twist of the cube on the desk (a quarter out and back, let go, as a knob
// springs back), or "C", goes from Sage to the clock and back. Sage comes apart into the rain (glyph_dissolve), the rain forms the time from the colon out, and the
// time shows with the rain falling behind and its colon blinking; back, the time falls apart into the rain and Sage
// forms out of it (glyph_form). The time is the internet's (NTP, with a time zone saved) or else the bridge's
// heartbeat; with neither it shows --:-- rather than invent one. While the clock is on, the player goes on underneath
// (the bridge's moods, and night with its dimming, the ink then green), no act plays ("e" answers that the clock is
// showing), a tap is neither answered nor told, the corner marks say what the hidden mood would, and Sage comes back
// in the mood it is in by then. A turn asked for during a transition waits for its end.
// It also comes on by itself, as a screen saver: in the idle mood with nothing happening for a while (3 minutes at
// first, "C idle"), once at least two of its fidgets have played. Then anything happening brings Sage back: a mood
// other than idle, an act other than a fidget, a tap (spent on that alone), a move, a shake, a spin, a twist or "C". A
// clock put on by hand ends only by a twist or "C". Never in the night mood, where Sage dozes, nor in the demo.
// Three taps on the glass (each within 700 ms of the last) put the clock on by hand while Sage shows: Sage answers the
// first at once as ever, and the third cuts that answer short for the dissolve (as a twist or "C" cuts an act short). A
// knock is a tap only on a cube that stood still 400 ms before it (motion.h), not in a hand tipped or rocked. A double
// tap or a shake (short or long) takes either clock away, the same way back, and a shake does nothing else then; the
// knocks that took it away never count toward three. What was owed while the clock showed comes when Sage is back: the
// hello for the bridge's return, and an act that took a screen saver away.
// While a new program asks on the glass (POST /update/ask), three taps by hand say yes to it instead, and nothing else
// from a hand is answered or told (askHands).
// When the time changes while it shows, only the places that change move, made of the same glyphs (sheet 27): each
// minute as particles, rain or decode, never the same way twice running; on the hour the particles at their biggest,
// from the colon out; at night (the green ink) the rain, slower and softer.
//
// Serial protocol (115200, newline-terminated), answered with "ok ..." or "err ...":
//   s <mood>          head to a mood: idle working alert done waiting longhaul night ...
//   s demo            showcase every mood and every act of the art, in turn, on a loop
//   e <act>           play an act the art (or a clip) holds; "e tap" and "e fidget" let the board choose one of the
//                     art's tap_* acts (all but tap_dizzy) or fidget_* acts, never the same twice running
//   o <working> <waiting> <unseen>   corner extras: counts of sessions working, waiting on you,
//                     and finished-but-not-looked-at (drawn over the animation)
//   c <RRGGBB>        body colour (fades over ~1 s); default Tangerine FF7A45
//   i                 motion sensor stats: peak jolt in the last few seconds, taps seen, threshold
//   g                 motion: which way is up in the sensor's axes (a unit vector), the body's lean in degrees and
//                     how far it has rolled in pixels, the acceleration beyond it
//                     (the move, in g) and how fast it turns (degrees a second)
//   T <g>             tap sensitivity: jolt (in g) that counts as a tap (default 0.15)
//   D <0|1>           frame timing: with 1, each frame drawn is reported as "fd <act> <frame> <us>", the
//                     microseconds its drawing took (inflating and drawing, not the push to the display)
//   M <0|1>           turns and jolts, to read a hand by: with 1, every turn on the desk it followed that went out 15
//                     degrees or more is reported as it closes, "turn out=<farthest, signed> net=<where it ended>
//                     all=<turned in all> ms=<how long> peak=<fastest, degrees a second> moved=<strongest move, g>
//                     shook=<0|1> spun=<0|1> twist=<0|1>", and every jolt as it settles, "jolt g=<peak> ms=<over the
//                     threshold> tilt=<up moved, degrees> turn=<degrees> rest=<ms it stood still before, at most 9999>
//                     ring=<ms it stirred after, told only> as=<tap|move|ignored|handled>" (motion.h; handled: a knock
//                     on a cube that did not stand still before it)
//   h <secs>          heartbeat from the bridge, with the local time of day (seconds since midnight);
//                     no reply. Any command counts as hearing from the bridge.
//   C [on|off|a|b|c]  the clock: alone it turns it on or off, as a twist does; on and off (or 1 and 0) say which;
//                     a, b or c sets its look (stacked digits, one line, seven segments; c at first), kept on the board.
//   C idle <minutes>  how long it idles before the clock comes on by itself, 0 to 240, 0 for never (3 at first; 0 also
//                     takes away a screen saver showing), kept with the look. Both answered "ok clock=<off|on|idle> look=<a|b|c> idle=<minutes>
//                     time=<HH:MM|--:-->", clock=idle when it came on by itself
//   ?                 report state: what plays, frame rate, slowest draw, the drawing's band height, the cores
//                     drawing and where their rows meet, frames kept drawn, and free memory
//   K                 checksum every instruction frame, drawn without the body colour: "k <frame> <crc32>"
//                     each (minutes; for checking a change to the renderer on the board)
//   W                 Wi-Fi status: connected or not, IP, signal, where the clock comes from
//   w <ssid>\t<password>\t<token>\t<tz>   save Wi-Fi details (USB only; tools/wifi_setup.py
//                     sends this so the password never passes through the bridge or its log),
//                     then restart. "w" alone forgets them.
//   X [2|3]           as if the glass were tapped (for testing): alone, one tap given straight; 2 or 3, that many knocks
//                     in a run, as two or three taps on the glass are
// The board prints "tap" when the glass is tapped, "moved <g>" when it was slid, tilted or nudged (with how hard),
// "taps 3" when the glass was tapped three times running (then "clock on" if that put the clock on),
// "spun <turns>" when it was spun on the desk three quarters of a turn or more, "twist <degrees>" when it was
// twisted a quarter out and back and let go, with how far it went out (then "clock on" or "clock off"; "clock idle"
// when it comes on by itself, "clock off" when something brings Sage back), and
// "shake <seconds>" when it has been moved hard for one to three seconds or more. With the bridge there that is all it does (Sage's mind chooses what plays, so nothing reacts
// twice); offline it plays one of the art's taps itself, as "e tap" does, and for a shake it is dizzy, or from three
// seconds the rain's dissolve and form. Moved or
// tilted, Sage's body leans on its treads (sheet 19), drawn by the board itself whether the bridge is there or not.
//
// The rain at its own moments, when the art holds the acts: glyph_form once the art is loaded after a boot;
// glyph_dissolve when it decides it is offline, glyph_form straight after it (the dissolve ends where the form
// starts, so it never cuts from the rain to the illustrated Sage); hello when the bridge comes back. Asleep (the
// night mood) it notices neither.
//
// On its own: with no word from the bridge for a minute (or since boot) it is "offline": it
// drops what it was showing, idles and fidgets (asleep at night if a heartbeat ever told it the
// time), and shows it on its antenna: the ball dark, and a faint ring going out every four seconds
// (antenna.h, where the art marks the ball; art that marks none shows a small unplugged-cable mark in
// the bottom-right corner instead). Just powered from a charger, it lives like this. When the bridge
// speaks again it prints "resync" so it resends, and the ball lights again with a bright ring.
//
// Wi-Fi (once set up): it joins your network as sage.local and takes the same commands over TCP
// port 4210, so the bridge can drive it without a USB data cable. A connection must start with
// "k <token>" (the pairing token from setup) within 5 s or it's dropped; until it has paired it waits
// beside the paired one, which it replaces only then, so a stranger on the network cannot cut the bridge
// off. Replies go to USB and to the paired client. It also sets its clock from the internet, so it
// sleeps at night on its own.
//
// Updates over Wi-Fi (tools/ota.py does all this): a small web server on port 80, every request
// carrying the pairing token in X-Sage-Token (compared in constant time).
//   GET  /info?app_len=N&art_len=M   SHA-256 of the first N bytes of the running program and the
//                                    first M bytes of the art, so the uploader sends only what changed;
//                                    "confirm": true says a new program needs the yes on the glass
//   POST /update/ask                 asks for that yes: the glass shows the question (ask.h) for 30 s, and
//                                    three taps by hand say yes; nothing over the network can ("X" is refused
//                                    while it shows, and knocks given by "X" never count)
//   GET  /update/ask                 where the question is: {"state": "none" | "waiting" | "yes" | "no",
//                                    "left": seconds, "why": the reason for a no}
//   POST /update/app                 new firmware.bin (application/octet-stream, X-Sage-MD5 checked),
//                                    written to the other program slot, then restart into it; refused (403)
//                                    without a yes given in the last minute, which it spends
//   POST /update/art                 new sage.bin (X-Sage-Sha256 checked) into the art partition, then restart
//   POST /clip                       an extra animation: a small file in sage.bin's layout holding only events
//                                    (X-Sage-Name names it, X-Sage-Size is its length). It is kept in RAM until
//                                    it restarts and plays like any other act ("e <name>"). No restart.
//                                    When there's no room for another it drops the one played longest ago and
//                                    prints "clip gone <name>", so the bridge knows to send it again.
//                                    X-Sage-Tap: 1 makes it a tap reaction: it is kept, and its acts are in the
//                                    running when the board chooses a tap.
// While an update streams in it shows a progress bar instead of animating. If the art is missing or
// bad it says so on screen but keeps Wi-Fi and updates working, so it can be fixed without a cable.
// On its own the device also: fidgets every minute or so while idle and offline, escalates "alert" to
// "waiting" after 45 s, slides "working" into "longhaul" after 10 min, and dims at night.

#include <Arduino.h>
#include <LovyanGFX.hpp>
#include <Wire.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <time.h>
#include <sys/time.h>
#include <stdarg.h>
#include <WebServer.h>
#include <Update.h>
#include <esp_partition.h>
#include <esp_ota_ops.h>
#include <esp_heap_caps.h>
#include <new>
#include "mbedtls/sha256.h"
#include <esp_rom_crc.h>
#define VEC_SWAPPED                    // the sprite buffer holds byte-swapped RGB565
#include "vec.h"
#include "glyphs.h"
#include "packed.h"
#include "antenna.h"
#include "motion.h"
#include "clock.h"
#include "ask.h"

constexpr int PIN_SCLK = 40, PIN_MOSI = 41, PIN_DC = 38, PIN_CS = 39, PIN_RST = 42, PIN_BL = 20;
constexpr bool PRISM_MIRROR = true;  // rotations 4–7 are mirrored for the prism
constexpr uint32_t ESCALATE_MS = 45000, LONGHAUL_MS = 10UL * 60 * 1000;
constexpr uint8_t BL_DAY = 255, BL_NIGHT = 70;
constexpr uint32_t HOST_TIMEOUT_MS = 60000;    // bridge heartbeats every 15 s
constexpr uint32_t OFFLINE_MARK_AFTER_MS = 8000;  // at boot, give the bridge a moment before showing the mark
constexpr uint8_t NIGHT_FROM = 0, NIGHT_UNTIL = 8;   // midnight to 8am; matches the bridge

class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ST7789 panel;
  lgfx::Bus_SPI bus;
 public:
  LGFX() {
    auto b = bus.config();
    b.spi_host = SPI2_HOST; b.spi_mode = 0; b.freq_write = 80000000;
    b.pin_sclk = PIN_SCLK; b.pin_mosi = PIN_MOSI; b.pin_miso = -1; b.pin_dc = PIN_DC;
    b.dma_channel = SPI_DMA_CH_AUTO;
    bus.config(b); panel.setBus(&bus);
    auto p = panel.config();
    p.pin_cs = PIN_CS; p.pin_rst = PIN_RST; p.pin_busy = -1;
    p.panel_width = 240; p.panel_height = 240; p.memory_width = 240; p.memory_height = 320;
    p.invert = true; p.readable = false;
    panel.config(p); setPanel(&panel);
  }
};
static LGFX tft;
static LGFX_Sprite fb(&tft);
static vec::Canvas cv;                 // draws instruction frames straight into fb: the top rows, on this core
static vec::Canvas* cv2 = nullptr;     // the bottom rows, on the other core (in PSRAM); none if it could not be made
// A canvas's coverage buffer holds a band of rows (vec.h) in internal RAM when there is room: a buffer the size of
// the picture fits only in PSRAM, where every shape's sweep over it made an illustrated frame take 130 to 180 ms. A
// shape's edges, written and read in order, its arcs and the clip masks (shared by rows) stay in PSRAM.
static bool setUp(vec::Canvas& c, bool internal) {
  for (int rows : {16, 8}) {
    if (!internal) break;
    size_t need = vec::STRIDE * (rows + 1) * sizeof(float);
    c.acc = (float*)heap_caps_calloc(need, 1, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    if (c.acc) { c.band = rows; break; }
  }
  if (!c.acc) { c.band = 16; c.acc = (float*)heap_caps_calloc(vec::STRIDE * (c.band + 1), sizeof(float), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT); }
  c.edges = (vec::Edge*)heap_caps_malloc(vec::MAX_EDGES * sizeof(vec::Edge), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  c.marks = (uint32_t*)heap_caps_calloc(vec::MARK_WORDS * c.band, 4, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  c.turns = (vec::Turn*)heap_caps_malloc(vec::TURNS * sizeof(vec::Turn), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (c.turns) for (int k = 0; k < vec::TURNS; k++) c.turns[k].n = -1;
  return c.acc && c.edges && c.marks;
}
static bool allocCanvas() {
  for (auto& m : cv.clips) m = (uint8_t*)heap_caps_malloc(vec::W * vec::H, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  return setUp(cv, true);
}
// An instruction frame is drawn by both cores at once: each plays the whole list for its own rows, which gives the
// pixels one canvas would, and the line between them moves toward an even share so they finish together.
static TaskHandle_t drawer = nullptr;
static SemaphoreHandle_t drawn = nullptr;
static const uint8_t* job = nullptr; static uint32_t jobLen = 0, drawerTook = 0;
static int split = vec::H / 2;
static void drawerTask(void*) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    uint32_t t = micros(); cv2->play(job, jobLen); drawerTook = micros() - t;
    xSemaphoreGive(drawn);
  }
}
static void startDrawer() {
  void* mem = heap_caps_malloc(sizeof(vec::Canvas), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (!mem) return;
  vec::Canvas* c = new (mem) vec::Canvas();
  c->fb = cv.fb; c->recolour = cv.recolour;
  for (int k = 0; k < vec::MAX_CLIPS; k++) c->clips[k] = cv.clips[k];
  if (!setUp(*c, false) || !(drawn = xSemaphoreCreateBinary())) return;     // internal RAM is kept for Wi-Fi
  cv2 = c;
  // priority 1, under the motion sensor's task on that core, so a tap is never missed for a frame
  if (xTaskCreatePinnedToCore(drawerTask, "draw", 6144, nullptr, 1, &drawer, 0) != pdPASS) drawer = nullptr;
}
static void playFrame(const uint8_t* p, uint32_t len) {
  if (!drawer) { cv.rowLo = 0; cv.rowHi = vec::H; cv.play(p, len); return; }
  cv.rowLo = 0; cv.rowHi = split; cv2->rowLo = split; cv2->rowHi = vec::H;
  job = p; jobLen = len; xTaskNotifyGive(drawer);
  uint32_t t = micros(); cv.play(p, len); uint32_t mine = micros() - t;
  xSemaphoreTake(drawn, portMAX_DELAY);
  if (mine > drawerTook + 1500 && split > 24) split -= 4;
  else if (drawerTook > mine + 1500 && split < vec::H - 24) split += 4;
}
static packed::Window win;             // compressed frames are inflated here (its buffer in PSRAM)
static tinfl_decompressor inflater;    // tinfl's state, 10,992 bytes: static, as it is too big for the loop's stack

// ---------- animation data: the "sage" flash partition, memory-mapped, plus any clips sent over Wi-Fi ----------
static const esp_partition_t* artPart = nullptr;
static const uint8_t* art = nullptr;            // mapped start of the partition
static size_t artSize = 0;                      // mapped length (the whole partition)
static esp_partition_mmap_handle_t artMap;
static bool mapArt() {
  artPart = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, (esp_partition_subtype_t)0x40, "sage");
  if (!artPart) return false;
  const void* ptr = nullptr;
  if (esp_partition_mmap(artPart, 0, artPart->size, ESP_PARTITION_MMAP_DATA, &ptr, &artMap) != ESP_OK) return false;
  art = (const uint8_t*)ptr; artSize = artPart->size;
  return true;
}

constexpr int MAX_MOODS = 12, MAX_SRC = 33;                    // source 0 is the flash art, the rest are clips
constexpr int MAX_SEQ = 750 + MAX_SRC - 1;                     // 750 sequences in the art, and one for each clip
enum Kind : uint8_t { LOOP = 0, TRANS = 1, EVENT = 2 };
struct Src {                                    // where a sequence's frames live
  const uint8_t* offsets = nullptr; const uint8_t* data = nullptr; const uint8_t* end = nullptr;
  glyphs::Atlas atlas;                           // the bitmaps its glyph frames draw with (version 6)
  uint8_t* own = nullptr; String name;           // a clip's RAM buffer and name
  uint32_t used = 0;                             // when it was last played (or arrived)
  bool tap = false;                              // a tap reaction: kept, and its acts in the running when the board chooses a tap
};
struct Anim {
  uint16_t nFrames = 0, nSeqs = 0; uint8_t fps = 24, nMoods = 0;
  uint8_t base[MAX_MOODS]; String moodName[MAX_MOODS];
  uint8_t kind[MAX_SEQ], from[MAX_SEQ], to[MAX_SEQ], src[MAX_SEQ]; uint16_t len[MAX_SEQ]; const uint8_t* seq[MAX_SEQ]; String name[MAX_SEQ];
  int16_t loopOf[MAX_MOODS], transOf[MAX_MOODS][MAX_MOODS];
  Src srcs[MAX_SRC];
  bool anchors = false;                          // its frames mark the antenna's ball (version 8's flags, bit 0)
  bool ok = false;
} A;

static inline uint16_t rd16(const uint8_t* p) { return p[0] | (p[1] << 8); }
static inline uint32_t rd32(const uint8_t* p) { return p[0] | (p[1] << 8) | (p[2] << 16) | (uint32_t(p[3]) << 24); }
static String rdStr(const uint8_t*& p) { int n = *p++; String s; s.reserve(n); for (int i = 0; i < n; i++) s += char(p[i]); p += n; return s; }
static int moodIndex(const String& n);

// Reads the flash art (si 0), or a clip into source si: its events join the list after the ones
// already there, with its moods matched to ours by name. Every read is bounds-checked: half-written
// or garbage data must fail cleanly (and leave Wi-Fi updates working), never crash.
// The balance poses (sheets 20, 21 and 23): a sequence of 3 * BALANCE_STEPS frames, lean (k - 6) * BALANCE_DEG
// degrees at 3 * k plus 0, 1 or 2 for swinging left, still or right; then, if the art has them, as many forward and
// back (toward you positive, swinging away, still or toward you), then as many turned (spun, (k - 6) * TURN_DEG
// degrees, swinging either way or still); -1 when it has none, and its body then does not answer.
constexpr int BALANCE_STEPS = 13; constexpr float BALANCE_DEG = 5, TURN_DEG = 10;
static int balanceSeq = -1;
static bool balanceBoth = false, balanceTurn = false;   // it has the forward and back poses, and the turned ones
static bool parseArt(const uint8_t* buf, size_t size, int si) {
  if (!buf || size < 16) return false;
  const uint8_t* p = buf; const uint8_t* end = buf + size;
  auto room = [&](size_t n) { return size_t(end - p) >= n; };
  bool clip = si > 0;
  if (memcmp(p, "SAGE", 4) != 0 && memcmp(p, "LUMP", 4) != 0) return false;   // LUMP: what the bake wrote before
  p += 4;
  uint16_t version = rd16(p); p += 2;            // 3: every frame is pixels. 4: a frame may be instructions. 5: up to 65535 sequences. 6: glyph frames and their atlas. 7: compressed frames. 8: flags
  if (version < 3 || version > 8) return false;
  uint16_t nFrames = rd16(p); p += 2;
  uint8_t nMoods = *p++, fps = *p++, moodOf[MAX_MOODS];
  uint8_t flags = version >= 8 ? *p++ : 0;
  if (nMoods > MAX_MOODS) return false;
  for (int m = 0; m < nMoods; m++) {
    if (!room(2) || !room(2 + p[1])) return false;
    uint8_t base = *p++; String name = rdStr(p);
    if (clip) { int k = moodIndex(name); if (k < 0) return false; moodOf[m] = k; continue; }
    A.base[m] = base; A.moodName[m] = name; A.loopOf[m] = -1; moodOf[m] = m;
    if (base >= nMoods) return false;
  }
  if (!clip) { A.nMoods = nMoods; A.fps = fps; A.nFrames = nFrames; A.nSeqs = 0; A.anchors = flags & 1; memset(A.transOf, -1, sizeof(A.transOf)); }
  int wide = version >= 5 ? 2 : 1;               // bytes in the sequence count
  if (!room(wide)) return false;
  int n = wide == 2 ? rd16(p) : *p, first = A.nSeqs; p += wide;
  if (first + n > MAX_SEQ) return false;
  for (int i = first; i < first + n; i++) {
    if (!room(4) || !room(4 + p[3] + 2)) return false;
    if (p[1] >= nMoods || p[2] >= nMoods || (clip && p[0] != EVENT)) return false;
    A.kind[i] = p[0]; A.from[i] = moodOf[p[1]]; A.to[i] = moodOf[p[2]]; A.src[i] = si; p += 3;
    A.name[i] = rdStr(p);
    A.len[i] = rd16(p); p += 2;
    if (!A.len[i] || !room(size_t(A.len[i]) * 2)) return false;
    A.seq[i] = p; p += A.len[i] * 2;
    for (int k = 0; k < A.len[i]; k++) if (rd16(A.seq[i] + 2 * k) >= nFrames) return false;
    if (A.kind[i] == LOOP) A.loopOf[A.from[i]] = i;
    else if (A.kind[i] == TRANS) A.transOf[A.from[i]][A.to[i]] = i;
  }
  if (!clip) for (int m = 0; m < nMoods; m++) if (A.loopOf[m] < 0) return false;
  if (!clip) {                                   // its balance poses, if the art has them, all of them (sheet 20)
    balanceSeq = -1;
    for (int i = first; i < first + n; i++)
      if (A.name[i] == "balance" && A.len[i] % (3 * BALANCE_STEPS) == 0 && A.len[i] <= 9 * BALANCE_STEPS) {
        balanceSeq = i; balanceBoth = A.len[i] >= 6 * BALANCE_STEPS; balanceTurn = A.len[i] == 9 * BALANCE_STEPS;
      }
  }
  glyphs::Atlas atlas;
  if (version >= 6 && !glyphs::parseAtlas(p, end, atlas)) return false;
  if (!room(size_t(nFrames) * 4)) return false;
  Src& S = A.srcs[si];
  S.offsets = p; p += nFrames * 4; S.data = p; S.end = end; S.atlas = atlas;
  size_t have = end - S.data;
  for (int f = 0; f < nFrames; f++) {             // the top two bits: 00 pixels, 01 compressed (version 7), 10 instructions, 11 glyphs (version 6)
    uint32_t o = rd32(S.offsets + 4 * f), kind = o >> 30; size_t at = o & 0x3FFFFFFF;
    if ((kind == 1 && version < 7) || (kind == 3 && version < 6)) return false;
    if (kind == 1) { if (!packed::check(S.offsets, S.data, have, nFrames, at)) return false; continue; }
    if (at >= have || (kind >= 2 && (at + 2 > have || at + 2 + rd16(S.data + at) > have))) return false;
    if (kind == 3 && rd16(S.data + at) < 2) return false;
  }
  A.nSeqs = first + n;
  return true;
}
static int moodIndex(const String& n) { for (int m = 0; m < A.nMoods; m++) if (A.moodName[m] == n) return m; return -1; }
static int eventIndex(const String& n) { for (int i = A.nSeqs - 1; i >= 0; i--) if (A.kind[i] == EVENT && A.name[i] == n) return i; return -1; }   // newest first

// ---------- body colour ----------
// Made for Lump's art, whose frames carried his body in pure magenta (FF00FF); Sage's has no such marker
// (docs/ROADMAP.md, Phase 6). The only colour besides the cream
// line (FFF1DC) and black (props with their own colour, like the yellow banana, are left alone). Every pixel is some mix  alpha*magenta + beta*cream  (plus black), and
// since magenta has no green, beta = G/241 and alpha = R/255 - beta. Swapping magenta for the
// current body colour recolours the fill, its soft edges, the tongue and the blanket alike.
static float tintR = 255, tintG = 122, tintB = 69;        // current (fading) colour, Tangerine
static float goalR = 255, goalG = 122, goalB = 69;        // colour we're fading to
static inline uint16_t sw16(uint16_t v) { return (v >> 8) | (v << 8); }
static uint16_t recolor(uint16_t stored) {               // stored = byte-swapped RGB565
  uint16_t v = sw16(stored);
  int r = (v >> 11) << 3, g = ((v >> 5) & 63) << 2, b = (v & 31) << 3;
  if (r < 8 && g < 8 && b < 8) return stored;            // black stays black
  float beta = g / 241.f, alpha = r / 255.f - beta;
  if (alpha <= 0.02f) return stored;                     // pure line colour: unchanged
  if (b < alpha * 255 + beta * 220 - 48) return stored;  // a real colour (the yellow banana): keep it
  int nr = min(255, int(alpha * tintR + beta * 255)), ng = min(255, int(alpha * tintG + beta * 241)), nb = min(255, int(alpha * tintB + beta * 220));
  return sw16(lgfx::color565(nr, ng, nb));
}

// The same swap for an instruction frame, done once per shape colour instead of once per pixel.
static void recolour8(uint8_t* c) {
  int r = c[0], g = c[1], b = c[2];
  if (r < 8 && g < 8 && b < 8) return;
  float beta = g / 241.f, alpha = r / 255.f - beta;
  if (alpha <= 0.02f || b < alpha * 255 + beta * 220 - 48) return;
  c[0] = min(255, int(alpha * tintR + beta * 255)); c[1] = min(255, int(alpha * tintG + beta * 241)); c[2] = min(255, int(alpha * tintB + beta * 220));
}

// A frame is drawing instructions (vec.h draws them), glyphs (glyphs.h), or pixels: RLE runs of
// [count][rgb565 big-endian]. The sprite buffer wants byte-swapped RGB565, which is big-endian byte
// order, so each run's two bytes go in as stored (then recoloured). Glyphs keep their colours: the
// body-colour swap was made for Lump's magenta (docs/ROADMAP.md, Phase 6). A compressed frame is first
// inflated into the window; one that does not inflate is not drawn, and said once. Afterwards cv.anchored says
// whether the frame marked its antenna's ball, and where.
// Instruction frames already drawn, kept in PSRAM: a mood's loop repeats a few frames (idle 43, working 21), and
// copying one back takes a fraction of drawing it again. Only the flash art's (a clip can be replaced), each with the
// body colour it was drawn in and where its antenna's ball is; the one used longest ago makes room.
struct Kept { int idx = -1; float r, g, b; bool anchored; int16_t ax, ay, ar; uint32_t used; uint16_t* px = nullptr; };
constexpr int MAX_KEPT = 44;
static Kept kept[MAX_KEPT];
static int nKept = 0;
static uint32_t keptClock = 0;
static bool keeping = true;                       // off while "K" draws without the body colour
static void allocKept() {
  const size_t frame = 240 * 240 * 2, spare = 2560 * 1024;    // PSRAM left for a clip's upload and the rest
  while (nKept < MAX_KEPT && heap_caps_get_free_size(MALLOC_CAP_SPIRAM) >= frame + spare) {
    kept[nKept].px = (uint16_t*)heap_caps_malloc(frame, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!kept[nKept].px) break;
    nKept++;
  }
}
static bool fromKept(uint16_t idx) {
  for (int i = 0; i < nKept; i++) {
    Kept& k = kept[i];
    if (k.idx != idx || k.r != tintR || k.g != tintG || k.b != tintB) continue;
    memcpy(fb.getBuffer(), k.px, 240 * 240 * 2);
    cv.anchored = k.anchored; cv.anchorX = k.ax; cv.anchorY = k.ay; cv.anchorR = k.ar;
    k.used = ++keptClock;
    return true;
  }
  return false;
}
static void toKept(uint16_t idx) {
  Kept* k = nullptr;
  for (int i = 0; i < nKept && !k; i++) if (kept[i].idx == idx) k = kept + i;
  for (int i = 0; i < nKept && !k; i++) if (kept[i].idx < 0) k = kept + i;
  if (!k) { k = kept; for (int i = 1; i < nKept; i++) if (kept[i].used < k->used) k = kept + i; }
  memcpy(k->px, fb.getBuffer(), 240 * 240 * 2);
  k->idx = idx; k->r = tintR; k->g = tintG; k->b = tintB;
  k->anchored = cv.anchored; k->ax = cv.anchorX; k->ay = cv.anchorY; k->ar = cv.anchorR; k->used = ++keptClock;
}
// The picture moved sideways by dx pixels, the background (black) coming in behind: how it rolls on the cube's floor.
static void rollPicture(int dx) {
  uint16_t* px = (uint16_t*)fb.getBuffer();
  int n = 240 - abs(dx);
  for (int y = 0; y < 240; y++) {
    uint16_t* row = px + y * 240;
    if (n <= 0) { memset(row, 0, 240 * 2); continue; }
    if (dx > 0) { memmove(row + dx, row, n * 2); memset(row, 0, dx * 2); }
    else { memmove(row, row - dx, n * 2); memset(row + n, 0, -dx * 2); }
  }
}
static void drawFrame(uint8_t src, uint16_t idx) {
  const Src& S = A.srcs[src];
  cv.anchored = false;
  uint32_t o = rd32(S.offsets + 4 * idx), kind = o >> 30;
  const uint8_t* p = S.data + (o & 0x3FFFFFFF);
  const uint8_t* end = S.end;
  bool keep = keeping && nKept && src == 0 && (kind == 1 ? packed::head(p).kind : kind) == 2;
  if (keep && fromKept(idx)) return;
  if (kind == 1) {
    packed::Head h = packed::head(p);
    const uint8_t* base = h.base == packed::NONE ? nullptr : S.data + (rd32(S.offsets + 4 * h.base) & 0x3FFFFFFF);
    bool known = win.bad == p;
    const uint8_t* q = win.open(p, base);
    if (!q) { if (!known) Serial.printf("frame %u does not inflate\n", idx); return; }
    kind = h.kind; p = q; end = q + h.size;
  }
  if (kind == 3) { glyphs::draw((uint16_t*)fb.getBuffer(), S.atlas, p + 2, rd16(p)); return; }
  if (kind == 2) { playFrame(p + 2, rd16(p)); if (keep) toKept(idx); return; }
  uint16_t* out = (uint16_t*)fb.getBuffer();
  int i = 0;
  uint16_t lastIn = 0xFFFF, lastOut = 0;
  while (i < 240 * 240 && p + 3 <= end) {
    int n = p[0]; uint16_t v = p[1] | (p[2] << 8); p += 3;
    if (v != lastIn) { lastIn = v; lastOut = recolor(v); }
    v = lastOut;
    if (i + n > 240 * 240) n = 240 * 240 - i;
    for (int k = 0; k < n; k++) out[i + k] = v;
    i += n;
  }
}

// ---------- player ----------
// Always inside one sequence: a mood's loop, a transition, or an event. Nothing ever cuts:
// a new target waits for the current transition/event to finish, then routes there.
static int target = 0, curMood = 0, curSeq = 0, pendingEvent = -1;
static int pendingThen = -1, follow = -1;     // an act that goes on at once from the pending one, and from the one playing
static int moodAfter = -1;   // a mood asked for while an act waits that has none drawn for it: it follows the act
static uint32_t seqStart = 0, loopSince = 0, nextFidget = 0;
static int lastFrame = -1;
static float fps = 0;
// The clock's state (the clock itself is further down): from the turn that starts it until Sage has formed again.
enum ClockState : uint8_t { CLOCK_OFF, CLOCK_LEAVING, CLOCK_FORMING, CLOCK_SHOWING, CLOCK_UNFORMING, CLOCK_RETURNING };
static ClockState clockState = CLOCK_OFF;
static bool clockWant = false, clockByHand = true;  // wanted on, and by a hand (a twist or "C") or else by itself, idle
static bool helloOwed = false; static String actOwed;   // owed to Sage when it is back from the clock
static uint32_t idleSince = 0; static int idleFidgets = 0;   // the idle wait: since when, and the fidgets played in it
static bool clockOn() { return clockState != CLOCK_OFF; }
static bool clockCovers() { return clockState >= CLOCK_FORMING; }    // the clock, not the player, is on the screen

static void say(const char* fmt, ...);   // below, with the link code
static void startSeq(int s) {
  curSeq = s; seqStart = millis(); lastFrame = -1; A.srcs[A.src[s]].used = seqStart;
  // for the idle clock a fidget is idling, any other act something happening
  if (A.kind[s] == EVENT) { if (A.name[s].startsWith("fidget_")) idleFidgets++; else { idleSince = seqStart; idleFidgets = 0; } }
}
static int nextHop(int a, int b) {
  if (A.transOf[a][b] >= 0) return A.transOf[a][b];
  if (A.base[a] != a) return A.transOf[a][A.base[a]];
  if (A.base[b] != b && A.transOf[a][A.base[b]] >= 0) return A.transOf[a][A.base[b]];
  return -1;
}
static int variantFor(int e, int m) {   // act e as drawn for mood m (name_<mood>, else its base mood's), or -1
  String n = A.name[e]; int u = n.lastIndexOf('_'), e2 = -1;
  if (u > 0) { e2 = eventIndex(n.substring(0, u) + "_" + A.moodName[m]); if (e2 < 0) e2 = eventIndex(n.substring(0, u) + "_" + A.moodName[A.base[m]]); }
  return e2;
}
static void settle(int m) {  // arrived in mood m's loop
  curMood = m;
  if (follow >= 0) { int f = follow; follow = -1; if (A.from[f] == m) return startSeq(f); }
  if (moodAfter >= 0 && pendingEvent < 0) { target = moodAfter; moodAfter = -1; }   // the act it waited for has played
  if (target != m) {
    int h = nextHop(m, target);
    if (h >= 0) return startSeq(h);
    curMood = m = target;  // nothing drawn for this route: cut (shouldn't happen)
  }
  // an act queued for a mood it never settled in (the bridge moved it on meanwhile): the same act drawn for the
  // mood it did land in (name_<mood>), if the art has one, rather than silently dropping it
  if (pendingEvent >= 0 && A.from[pendingEvent] != m) {
    int e2 = variantFor(pendingEvent, m);
    pendingEvent = e2;
    if (e2 < 0) pendingThen = -1;
  }
  if (pendingEvent >= 0 && A.from[pendingEvent] == m) {
    int e = pendingEvent; pendingEvent = -1; follow = pendingThen; pendingThen = -1;
    return startSeq(e);
  }
  static int loopMood = -1;                      // an act played from a mood and back does not restart its clock
  if (m != loopMood) { loopMood = m; loopSince = millis(); }
  startSeq(A.loopOf[m]);
}
static void setTarget(int m) {
  target = m;
  if (A.kind[curSeq] == LOOP) settle(curMood);
}
// The board's own choice of an act (for a tap, or a fidget), from whatever the art and the clips hold: one named
// prefix*, or for a tap one of a clip sent as a tap reaction; never `except`; drawn for the target mood if any is
// (else for its base mood, else any); and never the one it chose last time while there is another. "" if none.
static bool pickable(int i, const char* prefix, const char* except) {
  if (A.kind[i] != EVENT || A.name[i] == except) return false;
  bool tapClip = A.srcs[A.src[i]].tap && strcmp(prefix, "tap_") == 0;
  return (A.name[i].startsWith(prefix) || tapClip) && eventIndex(A.name[i]) == i;   // each name once: its newest
}
static int moodTier(int i) { return A.from[i] == target ? 0 : A.from[i] == A.base[target] ? 1 : 2; }
static String pickAct(const char* prefix, const char* except, String& last) {
  int tier = 3, n = 0, fresh = 0;
  for (int i = 0; i < A.nSeqs; i++) if (pickable(i, prefix, except)) tier = min(tier, moodTier(i));
  for (int i = 0; i < A.nSeqs; i++) if (pickable(i, prefix, except) && moodTier(i) == tier) { n++; if (A.name[i] != last) fresh++; }
  if (!n) return "";
  int k = random(fresh ? fresh : n);
  for (int i = 0; i < A.nSeqs; i++)
    if (pickable(i, prefix, except) && moodTier(i) == tier && (!fresh || A.name[i] != last) && k-- == 0) return last = A.name[i];
  return "";
}
static String lastTapAct, lastFidgetAct;
// the act playing cut short, for the clock to come at once (three taps, a twist or "C" putting it on)
static void cutAct() { if (A.kind[curSeq] == EVENT) { pendingEvent = pendingThen = follow = -1; settle(A.to[curSeq]); } }
// "tap" and "fidget" are the board's own choice (pickAct); any other name is an act, or resolves per mood to the
// one drawn for it (name_<mood>). `then` is an act to go on to at once after it. False if there is no such act.
static bool playEvent(String n, int then = -1) {
  if (clockOn()) return false;                                         // the clock queues its own two acts (clockStep)
  if (n == "tap") n = pickAct("tap_", "tap_dizzy", lastTapAct);      // dizzy is its patience run out, not an answer to a tap
  else if (n == "fidget") n = pickAct("fidget_", "", lastFidgetAct);
  if (!n.length()) return false;
  int e = eventIndex(n);
  if (e < 0) {
    e = eventIndex(n + "_" + A.moodName[target]);
    if (e < 0) e = eventIndex(n + "_" + A.moodName[A.base[target]]);
  }
  if (e < 0) return false;
  if (then < 0 && n == "glyph_dissolve") then = eventIndex("glyph_form");    // it ends in the rain: it always forms again
  pendingEvent = e; pendingThen = then;
  if (target != A.from[e]) setTarget(A.from[e]); else if (A.kind[curSeq] == LOOP) settle(curMood);
  return true;
}

// ---------- demo: every mood and every act of the art, in turn ----------
static bool demo = false;
static int demoStep = -1, demoMood = -1, demoAct = -1;
static uint32_t demoNext = 0;
static void runDemo(uint32_t now) {
  if (!demo || now < demoNext) return;
  if (++demoStep % 2 == 0) {                        // a mood for six seconds, with its transitions
    demoMood = (demoMood + 1) % A.nMoods; setTarget(demoMood); demoNext = now + 6000;
    return;
  }
  for (int k = 0; k < A.nSeqs; k++) if (A.kind[demoAct = (demoAct + 1) % A.nSeqs] == EVENT && demoAct != balanceSeq) break;   // the balance is poses, not an act
  demoNext = now + 1000;
  if (A.kind[demoAct] == EVENT && playEvent(A.name[demoAct])) demoNext = now + A.len[demoAct] * 1000UL / A.fps + 3000;   // and its way there
}

// ---------- things it does on its own ----------
static bool hostAlive(uint32_t now);
static void autoBehaviour(uint32_t now) {
  if (demo || A.kind[curSeq] != LOOP || target != curMood) return;
  const String& m = A.moodName[curMood];
  if (m == "idle" && pendingEvent < 0 && !hostAlive(now)) {      // with the bridge connected, it decides when Sage fidgets
    if (!nextFidget) nextFidget = now + 40000 + random(50000);
    if (now > nextFidget) { nextFidget = 0; playEvent("fidget"); }
  } else nextFidget = 0;
  int next = m == "alert" && now - loopSince > ESCALATE_MS ? moodIndex("waiting") : m == "working" && now - loopSince > LONGHAUL_MS ? moodIndex("longhaul") : -1;
  if (next >= 0) setTarget(next);                               // only a mood the art has
}

// ---------- backlight: dims gently at night ----------
static void backlight(uint32_t now) {
  static uint32_t last = 0; static float level = BL_DAY;
  if (now - last < 20) return; last = now;
  bool night = A.kind[curSeq] == LOOP && A.moodName[curMood] == "night";
  level += ((night ? BL_NIGHT : BL_DAY) - level) * 0.04f;
  analogWrite(PIN_BL, int(level));
}

// ---------- motion sensor (QMI8658 on I2C SDA 47 / SCL 48): tapping the glass ----------
// Sampled about 1000 times a second on core 0 so short taps aren't missed while core 1 is drawing.
// A tap is a sharp jolt on a cube at rest before it: the acceleration jumps away from its slow-moving average.
constexpr int IMU_SDA = 47, IMU_SCL = 48;
constexpr uint32_t KNOCK_MIN_MS = 100, KNOCK_GAP_MS = 700;    // knocks in a run: each this long after the last
static uint8_t imuAddr = 0;
static volatile bool tapPending = false;
static volatile float tapThreshold = 0.15f, peakJolt = 0;   // a light tap on the glass, measured on the board
static volatile uint32_t tapCount = 0;
static bool imuWrite(uint8_t reg, uint8_t v) { Wire.beginTransmission(imuAddr); Wire.write(reg); Wire.write(v); return Wire.endTransmission() == 0; }
static bool imuRead(uint8_t reg, uint8_t* buf, int n) {
  Wire.beginTransmission(imuAddr); Wire.write(reg); if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)imuAddr, n) != n) return false;
  for (int i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}
// A reset of the ESP32 does not reset the sensor: caught in the middle of a read, the sensor can go on holding SDA
// low, and then it never answers. Nine clocks let it finish its byte, and a STOP frees the bus.
static void i2cRecover() {
  pinMode(IMU_SDA, INPUT_PULLUP);
  pinMode(IMU_SCL, OUTPUT_OPEN_DRAIN);
  digitalWrite(IMU_SCL, HIGH);
  for (int i = 0; i < 9 && digitalRead(IMU_SDA) == LOW; i++) {
    digitalWrite(IMU_SCL, LOW); delayMicroseconds(5);
    digitalWrite(IMU_SCL, HIGH); delayMicroseconds(5);
  }
  pinMode(IMU_SDA, OUTPUT_OPEN_DRAIN);
  digitalWrite(IMU_SDA, LOW); delayMicroseconds(5);
  digitalWrite(IMU_SCL, HIGH); delayMicroseconds(5);
  digitalWrite(IMU_SDA, HIGH); delayMicroseconds(5);
}

static bool imuInit() {
  for (int attempt = 0; attempt < 4; attempt++) {
    if (attempt) { Wire.end(); i2cRecover(); delay(10); }
    Wire.begin(IMU_SDA, IMU_SCL, 400000);
    for (uint8_t a : {0x6B, 0x6A}) {
      imuAddr = a; uint8_t who = 0;
      if (imuRead(0x00, &who, 1) && who == 0x05) {
        imuWrite(0x60, 0xB0); delay(20);          // soft reset
        imuWrite(0x02, 0x40);                     // CTRL1: register auto-increment, little endian
        imuWrite(0x03, 0x13);                     // CTRL2: accel +-4 g, about 1000 Hz: a light tap lasts a few ms
        imuWrite(0x04, 0x63);                     // CTRL3: gyroscope +-1024 dps, about 900 Hz: a shake turns fast
        imuWrite(0x08, 0x03);                     // CTRL7: accelerometer and gyroscope on
        return true;
      }
    }
  }
  imuAddr = 0; return false;
}
// How the cube moves (motion.h): fed every sample here, on core 0; what the loop reads is copied out after each one,
// and what it reports is handed over as flags the loop clears.
static motion::Motion mo;
static volatile float upX = 0, upY = 0, upZ = 1, linX = 0, linY = 0, linZ = 0, spin = 0;
static volatile float lean = 0, slide = 0, leanRate = 0, pitch = 0, pitchRate = 0, turn = 0, turnRate = 0, spinSoFar = 0;
static volatile bool shakePending = false, movedPending = false, spunPending = false, twistPending = false;
static volatile bool doublePending = false, triplePending = false, turnPending = false, joltPending = false;
static volatile bool knocksReset = false; static volatile int knocksAsked = 0;   // the run started over; knocks given by "X"
static volatile float joltPeak = 0, joltTilt = 0, joltTurn = 0;
static volatile uint32_t joltMs = 0, joltRest = 0, joltRing = 0; static volatile uint8_t joltAs = 0;
static volatile float turnOut = 0, turnNet = 0, turnAll = 0, turnPeak = 0, turnMoved = 0;
static volatile uint32_t turnMs = 0; static volatile uint8_t turnFlags = 0;   // shook, spun, twist: bits 2, 1, 0
static volatile float shakeSecs = 0, movedPeak = 0, spunTurns = 0, twistDeg = 0;
// The run of knocks, kept by the motion task (or by the loop with no motion sensor). A knock at t: in the run (each 100
// to 700 ms after the last: the second is a double tap, the third a triple), and a tap unless under 600 ms after one
// (one tap's ringing) or the third (the clock's, never a tap of its own). A run with a knock given by "X" in it is
// marked, so its triple never says yes to a new program: only a hand on the glass does.
static uint32_t lastTap = 0, lastKnock = 0; static int knocks = 0;
static bool runGiven = false; static volatile bool tripleGiven = false;
static void knock(uint32_t t, bool given = false) {
  bool third = false;
  if (!lastKnock || t - lastKnock >= KNOCK_MIN_MS) {
    bool inRun = lastKnock && t - lastKnock <= KNOCK_GAP_MS;
    knocks = inRun ? knocks + 1 : 1;
    runGiven = (inRun && runGiven) || given;
    lastKnock = t;
    if (knocks == 2) doublePending = true;
    if (knocks == 3) { tripleGiven = runGiven; triplePending = true; third = true; }
  }
  if (!third && t - lastTap > 600) { lastTap = t; tapCount++; tapPending = true; }
}
// asked of the run from the loop: started over (the knocks that took the clock away), or knocks given by "X 2" or "X 3"
static void knocksOver() { if (imuAddr) knocksReset = true; else { knocks = 0; lastKnock = 0; } }
static void knocksGiven(int n) { if (imuAddr) knocksAsked = n; else for (int i = 0; i < n; i++) knock(millis() + i * KNOCK_MIN_MS, true); }
static void imuTask(void*) {
  float avg = 1.f; uint32_t peakAt = 0, lastT = micros(), lastInstant = 0;
  for (;;) {
    uint8_t b[12];
    if (imuRead(0x35, b, 12)) {
      float x = int16_t(b[0] | b[1] << 8) / 8192.f, y = int16_t(b[2] | b[3] << 8) / 8192.f, z = int16_t(b[4] | b[5] << 8) / 8192.f;
      float gx = int16_t(b[6] | b[7] << 8) / 32.f, gy = int16_t(b[8] | b[9] << 8) / 32.f, gz = int16_t(b[10] | b[11] << 8) / 32.f;
      float mag = sqrtf(x * x + y * y + z * z), jolt = fabsf(mag - avg);
      uint32_t t = micros(); float dt = (t - lastT) * 1e-6f; lastT = t; if (dt > 0.05f) dt = 0.05f;
      mo.tapG = tapThreshold;
      mo.step(x, y, z, gx, gy, gz, dt, millis());
      upX = mo.upX; upY = mo.upY; upZ = mo.upZ; linX = mo.linX; linY = mo.linY; linZ = mo.linZ; spin = mo.spin;
      lean = mo.lean; leanRate = mo.leanRate; slide = mo.slide; pitch = mo.pitch; pitchRate = mo.pitchRate;
      turn = mo.turn; turnRate = mo.turnRate; spinSoFar = mo.spinSoFar;
      if (mo.shakePending) { shakeSecs = mo.shakeSecs; shakePending = true; mo.shakePending = false; }
      if (mo.movedPending) { movedPeak = mo.movedPeak; movedPending = true; mo.movedPending = false; }
      if (mo.spunPending) { spunTurns = mo.spunTurns; spunPending = true; mo.spunPending = false; }
      if (mo.twistPending) { twistDeg = mo.twistDeg; twistPending = true; mo.twistPending = false; }
      if (mo.turnPending) {
        turnOut = mo.turnOut; turnNet = mo.turnNet; turnAll = mo.turnAll; turnPeak = mo.turnPeak; turnMoved = mo.turnMoved; turnMs = mo.turnMs;
        turnFlags = (mo.turnShook ? 4 : 0) | (mo.turnSpun ? 2 : 0) | (mo.turnTwist ? 1 : 0); turnPending = true; mo.turnPending = false;
      }
      avg += (mag - avg) * 0.008f;                 // about 125 ms of history at 1000 samples a second
      uint32_t now = millis();
      if (jolt > peakJolt || now - peakAt > 4000) { peakJolt = jolt; peakAt = now; }
      // The tap rule: a jolt over the threshold as it begins on a cube 400 ms at rest (motion.h's struck) is a knock at
      // once; the author chose that over waiting to see the cube after it. A knock the rule missed (sideways, or soft
      // for its jolt) still counts once motion.h has seen it settle, from when it began.
      if (knocksReset) { knocksReset = false; knocks = 0; lastKnock = 0; }   // the knocks that took the clock away
      if (knocksAsked) { int n = knocksAsked; knocksAsked = 0; for (int i = 0; i < n; i++) knock(now + i * KNOCK_MIN_MS, true); }
      if (jolt > tapThreshold && mo.struck && (!lastInstant || now - lastInstant >= KNOCK_MIN_MS)) { lastInstant = now; knock(now); }   // struck lasts a few samples
      if (mo.knockPending) { mo.knockPending = false; if (!lastInstant || int32_t(lastInstant - (mo.knockAt - 20)) < 0) knock(mo.knockAt); }
      if (mo.joltPending) {
        joltPeak = mo.joltPeak; joltMs = mo.joltMs; joltTilt = mo.joltTilt; joltTurn = mo.joltTurn; joltRest = mo.joltRest; joltRing = mo.joltRing;
        joltAs = mo.joltAs; joltPending = true; mo.joltPending = false;
      }
    }
    vTaskDelay(pdMS_TO_TICKS(1));
  }
}

// ---------- talking back: USB, and the Wi-Fi client if there is one ----------
constexpr uint16_t NET_PORT = 4210;
static String wifiSsid, netToken, tzRule;     // from flash (Preferences "sage"); password stays there
static bool wifiStarted = false, mdnsUp = false, netAuthed = false;
static WiFiServer server(NET_PORT);
static WiFiClient net;                         // the paired client: the bridge
static WiFiClient joining;                     // a newer connection, until it pairs or JOIN_MS runs out
constexpr uint32_t JOIN_MS = 5000;
// The pairing token, compared in constant time for its length (no early exit at the first byte that differs). The
// length is not secret: the setup makes every token the same length.
static bool tokenIs(const String& given) {
  if (netToken.length() < 8 || given.length() != netToken.length()) return false;
  uint8_t d = 0;
  for (unsigned i = 0; i < given.length(); i++) d |= uint8_t(given[i] ^ netToken[i]);
  return d == 0;
}
static void say(const char* fmt, ...) {
  char b[256]; va_list ap; va_start(ap, fmt); vsnprintf(b, sizeof b, fmt, ap); va_end(ap);
  Serial.println(b);
  if (netAuthed && net.connected()) net.println(b);
}

// ---------- on its own: no bridge ----------
static uint32_t lastHost = 0, clockAt = 0;
static int32_t clockBase = -1;                 // seconds since local midnight at clockAt; -1 = unknown
static bool hostSeen = false, offline = true;  // offline until the bridge says something
static uint32_t offlineSince = 0, relinkAt = 0;  // when it went offline; when its ball lit again
static bool relinking = false;
static bool offlineMark(uint32_t now);
static bool antennaDark(uint32_t now);
static int ovWorking = 0, ovWaiting = 0, ovUnseen = 0;
static bool hostAlive(uint32_t now) { return hostSeen && now - lastHost < HOST_TIMEOUT_MS; }
static bool nightHour(int h) {                 // works whether or not the window wraps past midnight
  return NIGHT_FROM < NIGHT_UNTIL ? (h >= NIGHT_FROM && h < NIGHT_UNTIL) : (h >= NIGHT_FROM || h < NIGHT_UNTIL);
}
static bool nightNow(uint32_t now) {
  struct tm t;                                 // the internet's clock first, then the bridge's
  if (tzRule.length() && getLocalTime(&t, 0)) return nightHour(t.tm_hour);
  if (clockBase < 0) return false;
  return nightHour(((clockBase + (now - clockAt) / 1000) % 86400) / 3600);
}
// asleep, or about to be: it notices neither the bridge going nor its coming back
static uint32_t wokenAt = 0;                   // offline: when a touch or a move last woke it; awake a while after
constexpr uint32_t WOKEN_MS = 5UL * 60 * 1000;
static bool asleep(uint32_t now) { return (nightNow(now) && (!wokenAt || now - wokenAt > WOKEN_MS)) || A.moodName[target] == "night"; }
static void heardFromHost() {
  bool was = offline, back = offline && hostSeen;   // it had the bridge before, and lost it
  lastHost = millis();
  if (antennaDark(lastHost)) { relinking = true; relinkAt = lastHost; }   // its ball lights again, with a ring
  hostSeen = true; offline = false;
  if (was) say("resync");           // the bridge resends mood, colour and corner extras
  if (back && A.ok && !demo && !asleep(lastHost)) { if (clockOn()) helloOwed = true; else playEvent("hello"); }
}
static void runOffline(uint32_t now) {
  if (!offline && !hostAlive(now)) {           // lost the bridge: forget what it last told us, and go into the rain
    offline = true; offlineSince = now; relinking = false; helloOwed = false;
    ovWorking = ovWaiting = ovUnseen = 0;
    goalR = 255; goalG = 122; goalB = 69;      // back to Tangerine (a usage or meeting colour would be stale)
    if (!demo && !asleep(now)) playEvent("glyph_dissolve", eventIndex("glyph_form"));
  }
  if (!offline || demo) return;
  int want = moodIndex(nightNow(now) && (!wokenAt || now - wokenAt > WOKEN_MS) ? "night" : "idle");
  if (want >= 0 && target != want && pendingEvent < 0 && A.kind[curSeq] == LOOP) setTarget(want);
}
static bool offlineMark(uint32_t now) { return offline && !demo && now > OFFLINE_MARK_AFTER_MS; }
// shown on its antenna when the art marks it, else in a corner
static bool antennaDark(uint32_t now) { return A.anchors && offlineMark(now); }
static bool cornerMark(uint32_t now) { return !A.anchors && offlineMark(now); }
// What its antenna shows, as a number that changes whenever the drawing does: -1 nothing (the art's own ball), 0 the
// ball dark, 1 + k the dark ball and the faint ring at step k, -2 - k the relink's ring at step k.
static int antennaStep(uint32_t now) {
  if (antennaDark(now)) {
    uint32_t k = (now - offlineSince) % (antenna::EVERY * 1000 / antenna::FPS) * antenna::FPS / 1000;   // never overflows
    return k < antenna::RING ? 1 + int(k) : 0;
  }
  if (relinking && !offline) {
    uint32_t ms = now - relinkAt;
    if (ms < 1000 && ms * antenna::FPS / 1000 < antenna::RELINK) return -2 - int(ms * antenna::FPS / 1000);
    relinking = false;
  }
  return -1;
}
// over the frame just drawn, at the ball it marks (a frame with none shows nothing extra)
static void drawAntenna(int step) {
  static uint8_t buf[antenna::MAX];
  if (step == -1 || !cv.anchored) return;
  int n = step >= 0 ? antenna::offline(buf, cv.anchorX, cv.anchorY, cv.anchorR, step - 1)
                    : antenna::relink(buf, cv.anchorX, cv.anchorY, cv.anchorR, -2 - step);
  cv.rowLo = 0; cv.rowHi = vec::H; cv.play(buf, n);
}
// a little unplugged cable, gently reaching for its socket (art that does not mark its antenna)
static void drawOfflineMark(uint32_t now) {
  float t = now / 1000.f, k = 0.45f + 0.3f * sinf(t * 2.1f);
  uint16_t c = lgfx::color565(255 * k, 241 * k, 220 * k);
  int px = 200 + int(2.5f + 2.5f * sinf(t * 1.3f));  // plug drifts 0..5 px, never reaches the socket
  fb.fillRect(186, 226, px - 186, 2, c);              // cable
  fb.fillRoundRect(px, 221, 9, 12, 2, c);             // plug
  fb.fillRect(px + 9, 223, 4, 2, c); fb.fillRect(px + 9, 229, 4, 2, c);  // prongs
  fb.fillRoundRect(220, 219, 4, 16, 1, c);            // socket
}

// ---------- the clock (sheet 25) ----------
// What clock.h needs and what goes round it: the time, the look, the two acts of the art it waits on, and the frame
// it builds each time the rain moves. The rain keeps its own time on twos (as the art's glyph acts do), carried on from
// where glyph_dissolve left it, and each phase starts at one of its ticks, so a frame is built at most 12 times a
// second (and when the colon blinks).
constexpr uint32_t CLOCK_FORM_TICKS = 64, CLOCK_UNFORM_TICKS = 64;    // as long as glyph_form takes to form Sage
constexpr double CLOCK_RAIN = 0.25;                                   // the rain behind the time (sheet 25)
constexpr int IDLE_FIDGETS = 2;                  // played before the clock comes on by itself
static uint8_t clockLook = 2;                    // 0 a, 1 b, 2 c (seven segments, the default); Preferences "clock"
static int clockSeq = -1;                        // the act it waits on: the dissolve on the way in, the form on the way out
static uint32_t clockRainAt = 0, clockRain0 = 0, clockPhase = 0;    // the rain's time: started when, from what; the phase's first tick
static clockface::Face* face = nullptr;          // in PSRAM, as are the frame it builds and the change under way
static uint8_t* clockOut = nullptr;
static clockface::Change* moving = nullptr;
static int8_t shown[4] = {-2, -2, -2, -2}, changeFrom[4];  // the time last shown, and the one a change comes from
static int shownLook = -1, lastWay = -1;
static uint32_t changeAt = 0;                    // the rain's tick the change under way started at
static bool clockReady() { return face && face->found > 0; }
static uint32_t clockTick(uint32_t now) { return (clockRain0 + uint32_t(uint64_t(now - clockRainAt) * A.fps / 1000)) & ~1u; }
static uint8_t clockIdleMin = 3;                 // idle this long, in minutes, and it comes on by itself; 0 never
static void clockLoad() {
  Preferences pr; pr.begin("clock", true); clockLook = pr.getUChar("look", 2); clockIdleMin = pr.getUChar("idle", 3); pr.end();
  if (clockLook > 2) clockLook = 2;
  if (clockIdleMin > 240) clockIdleMin = 3;
}
static void clockSave() { Preferences pr; pr.begin("clock", false); pr.putUChar("look", clockLook); pr.putUChar("idle", clockIdleMin); pr.end(); }
// something happened: the idle wait starts over, and a clock that came on by itself goes
static void stirred(uint32_t now) {
  idleSince = now; idleFidgets = 0;
  if (clockWant && !clockByHand) { clockWant = false; say("clock off"); }
}
// the clock as a screen saver, each pass of the loop: on by itself after the idle wait, off as soon as it is not idle
static void idleClock(uint32_t now) {
  if (demo || curMood != target || A.moodName[target] != "idle") return stirred(now);
  if (!clockWant && clockState == CLOCK_OFF && clockIdleMin && clockReady() && idleFidgets >= IDLE_FIDGETS && now - idleSince >= clockIdleMin * 60000UL) {
    clockWant = true; clockByHand = false; say("clock idle");
  }
}
// The time it shows: the internet's, else the bridge's heartbeat; false with neither. ms: into the second, for the colon.
static bool timeNow(uint32_t now, int& hh, int& mm, int& ms) {
  struct tm t;
  if (tzRule.length() && getLocalTime(&t, 0)) {
    struct timeval tv; gettimeofday(&tv, nullptr);
    hh = t.tm_hour; mm = t.tm_min; ms = tv.tv_usec / 1000;
    return true;
  }
  if (clockBase < 0) return false;
  uint32_t el = now - clockAt, sec = (uint32_t(clockBase) + el / 1000) % 86400;
  hh = sec / 3600; mm = sec / 60 % 60; ms = el % 1000;
  return true;
}
static void clockForm(uint32_t now, bool fresh, uint32_t rain0) {
  if (fresh) { clockRainAt = now; clockRain0 = rain0; }
  clockState = CLOCK_FORMING; clockPhase = clockTick(now);
}
// an act of the art queued for the clock, as playEvent() queues one, with nothing chained after it
static void clockQueue(int e) {
  pendingEvent = e; pendingThen = -1; follow = -1;
  if (target != A.from[e]) setTarget(A.from[e]); else if (A.kind[curSeq] == LOOP) settle(curMood);
}
// Sage back from the clock: the hello owed to the bridge's return, then the act that took a screen saver away
static void clockGone() {
  clockState = CLOCK_OFF;
  bool hello = helloOwed && !offline && !asleep(millis());
  int act = actOwed.length() ? eventIndex(actOwed) : -1;
  if (hello) playEvent("hello", act);
  else if (actOwed.length()) playEvent(actOwed);
  helloOwed = false; actOwed = "";
}
// Each pass of the loop: on to the next phase when the one under way is over. The end of the dissolve is caught where
// the loop ends a sequence (clockLeft).
static void clockStep(uint32_t now) {
  uint32_t tp = clockState >= CLOCK_FORMING ? clockTick(now) - clockPhase : 0;
  switch (clockState) {
    case CLOCK_OFF: {
      if (!clockWant) break;
      int e = eventIndex("glyph_dissolve");
      if (e < 0) { clockForm(now, true, 0); break; }                // none drawn: the rain forms the time at once
      clockSeq = e; clockState = CLOCK_LEAVING;
      if (curSeq == e) { pendingEvent = -1; pendingThen = -1; follow = -1; break; }   // already going (the bridge gone): the time after it, not Sage
      clockQueue(e);
      break;
    }
    case CLOCK_LEAVING:
      if (curSeq != clockSeq && pendingEvent != clockSeq) clockForm(now, true, 0);    // the dissolve was lost: form at once
      break;
    case CLOCK_FORMING:
      if (tp >= CLOCK_FORM_TICKS) { clockState = clockWant ? CLOCK_SHOWING : CLOCK_UNFORMING; clockPhase = clockTick(now); }
      break;
    case CLOCK_SHOWING:
      if (!clockWant) { clockState = CLOCK_UNFORMING; clockPhase = clockTick(now); }
      break;
    case CLOCK_UNFORMING: {
      if (tp < CLOCK_UNFORM_TICKS) break;
      if (clockWant) { clockForm(now, false, 0); break; }
      int e = eventIndex("glyph_form"), back = target;
      if (e < 0) { clockGone(); break; }                             // none drawn: Sage is back at once
      clockSeq = e; clockState = CLOCK_RETURNING;
      clockQueue(e);
      if (back != A.from[e]) moodAfter = back;                       // then on to the mood it is in
      break;
    }
    case CLOCK_RETURNING:                                            // the rain holds until Sage's form starts
      if (curSeq == clockSeq || pendingEvent != clockSeq) clockGone();
      break;
  }
}
// sequence s has played to its end: if it was the dissolve, the time forms where its rain left off
static void clockLeft(int s, uint32_t now) {
  if (clockState == CLOCK_LEAVING && s == clockSeq) clockForm(now, true, A.len[s] & ~1u);
}
// what the clock shows now: the four places, the colon, and what changes the frame (the rain's tick and the colon)
static int clockNow(uint32_t now, int8_t chars[4], bool& colon) {
  int hh, mm, ms;
  bool known = timeNow(now, hh, mm, ms);
  if (known) { chars[0] = hh / 10; chars[1] = hh % 10; chars[2] = mm / 10; chars[3] = mm % 10; }
  else chars[0] = chars[1] = chars[2] = chars[3] = clockface::DASH;
  colon = !known || ms < 500;                                        // it blinks with the seconds; with no time, it stays
  return 0x40000000 | int(((clockTick(now) << 1) | (colon ? 1 : 0)) & 0x3FFFFFFF);    // never a frame of the art's
}
// Each pass: a change of the time starts when the time shown changes while the clock shows, in the same look, and ends
// after its ticks. The way: at night the soft rain, on the hour the big particles, else one of the three, never the
// same as the last (the hour's counts as particles, the night's as rain).
static void clockChanging(uint32_t now) {
  if (!moving || !clockCovers()) { if (moving) moving->way = -1; shownLook = -1; return; }
  namespace cf = clockface;
  int8_t chars[4], still[4]; bool colon;
  clockNow(now, chars, colon);
  uint32_t te = clockTick(now);
  if (clockState == CLOCK_SHOWING && shownLook == clockLook && memcmp(chars, shown, 4)) {
    int way;
    if (A.moodName[target] == "night") way = cf::NIGHT_RAIN;
    else if (chars[2] == 0 && chars[3] == 0) way = cf::HOUR;
    else {
      int last = lastWay == cf::HOUR ? cf::PARTICLES : lastWay == cf::NIGHT_RAIN ? cf::RAIN_FALL : lastWay;
      if (last < 0) way = random(3); else { way = random(2); if (way >= last) way++; }
    }
    memcpy(changeFrom, shown, 4);
    if (cf::prepare(*moving, clockLook, way, changeFrom, chars, still)) { changeAt = te; lastWay = way; }
  }
  if (moving->way >= 0 && (clockState != CLOCK_SHOWING || te - changeAt >= uint32_t(cf::changeTicks(moving->way)))) moving->way = -1;
  memcpy(shown, chars, 4); shownLook = clockLook;
}
static void drawClock(uint32_t now) {
  int8_t chars[4], still[4]; bool colon;
  clockNow(now, chars, colon);
  bool changing = moving && moving->way >= 0;
  if (changing) for (int p = 0; p < 4; p++) still[p] = changeFrom[p] != chars[p] ? clockface::NONE : chars[p];
  namespace cf = clockface;
  double tp = clockTick(now) - clockPhase, reveal = 1, rain = CLOCK_RAIN;
  int mode = cf::FULL;
  if (clockState == CLOCK_FORMING) {                                 // as glyph_form forms Sage, down to the clock's rain
    mode = cf::FORM; reveal = cf::q(cf::ease(cf::seg(tp, 0, CLOCK_FORM_TICKS)), 0.02); rain = cf::q(0.9 - 0.65 * cf::seg(tp, 0, CLOCK_FORM_TICKS), 0.05);
  } else if (clockState == CLOCK_UNFORMING) {
    mode = cf::DISSOLVE; reveal = cf::q(1 - cf::ease(cf::seg(tp, 0, CLOCK_UNFORM_TICKS)), 0.02); rain = cf::q(0.25 + 0.65 * cf::seg(tp, 0, CLOCK_UNFORM_TICKS), 0.05);
  } else if (clockState == CLOCK_RETURNING) { mode = cf::DISSOLVE; reveal = 0; rain = 0.9; }
  cf::read(*face, clockLook, changing ? still : chars, colon);
  double u = changing ? cf::clamp01(double(clockTick(now) - changeAt) / cf::changeTicks(moving->way)) : 0;
  uint32_t n = cf::frame(*face, clockOut, mode, reveal, rain, A.moodName[target] == "night", clockTick(now), changing ? moving : nullptr, u);
  glyphs::draw((uint16_t*)fb.getBuffer(), A.srcs[0].atlas, clockOut, n);
  cv.anchored = false;
}
static void clockReply() {
  int8_t chars[4]; bool colon;
  clockNow(millis(), chars, colon);
  auto c = [&](int p) { return chars[p] == clockface::DASH ? '-' : char('0' + chars[p]); };
  char t[6] = {c(0), c(1), ':', c(2), c(3), 0};
  say("ok clock=%s look=%c idle=%u time=%s", !clockWant ? "off" : clockByHand ? "on" : "idle", 'a' + clockLook, (unsigned)clockIdleMin, t);
}

// ---------- corner extras ----------
// Small marks drawn over the animation so nothing is hidden when several sessions are busy:
//   bottom-left  three bouncing dots: something is working in the background
//   top-left     amber dots, one per session waiting on you (when more than the mood can show)
//   top-right    a twinkling sparkle: something finished that you haven't looked at yet
static uint16_t rgb(uint8_t r, uint8_t g, uint8_t b) { return lgfx::color565(r, g, b); }
// Each mark shows only where the mood does not already say it; over the clock no mood shows, so every mark does.
static bool overlayVisible() {
  if (cornerMark(millis())) return true;
  const String& m = A.moodName[target];
  bool shown = !clockCovers(), workingMood = shown && (m == "working" || m == "longhaul"), alertMood = shown && (m == "alert" || m == "waiting");
  return (ovWorking > 0 && !workingMood) || ovWaiting >= 2 || (ovWaiting >= 1 && !alertMood) || (ovUnseen > 0 && !(shown && m == "done"));
}
static void drawOverlay(uint32_t now) {
  if (cornerMark(now)) drawOfflineMark(now);
  const String& m = A.moodName[target];
  bool shown = !clockCovers(), workingMood = shown && (m == "working" || m == "longhaul"), alertMood = shown && (m == "alert" || m == "waiting");
  float t = now / 1000.f;
  if (ovWorking > 0 && !workingMood) {
    for (int i = 0; i < 3; i++) {
      float b = max(0.f, sinf(t * 6 - i * 0.9f));
      fb.fillCircle(16 + i * 10, 226 - b * 4, 2.5f, rgb(255 * (0.45f + 0.55f * b), 241 * (0.45f + 0.55f * b), 220 * (0.45f + 0.55f * b)));
    }
  }
  if (ovWaiting >= 2 || (ovWaiting >= 1 && !alertMood)) {
    float pulse = 0.6f + 0.4f * sinf(t * 5);
    for (int i = 0; i < min(ovWaiting, 5); i++) fb.fillCircle(14 + i * 11, 14, 3.5f, rgb(255 * pulse, 181 * pulse, 71 * pulse));
  }
  if (ovUnseen > 0 && !(shown && m == "done")) {
    for (int k = 0; k < min(ovUnseen, 2); k++) {
      float s = (k ? 4.f : 6.f) * (0.75f + 0.25f * sinf(t * 4 + k * 2));
      int x = 224 - k * 13, y = 16 + k * 6;
      uint16_t c = rgb(200, 255, 210);
      fb.fillTriangle(x, y - s, x + s * 0.3f, y, x - s * 0.3f, y, c); fb.fillTriangle(x, y + s, x + s * 0.3f, y, x - s * 0.3f, y, c);
      fb.fillTriangle(x - s, y, x, y - s * 0.3f, x, y + s * 0.3f, c); fb.fillTriangle(x + s, y, x, y - s * 0.3f, x, y + s * 0.3f, c);
    }
  }
}

// ---------- a new program, only with a yes on the glass ----------
// POST /update/ask puts the question on the glass (ask.h) for ASK_MS: three taps by hand say yes, and POST /update/app
// then takes one program within ARMED_MS. While the question shows it covers the glass: the player goes on underneath,
// and no tap, move, shake, spin or twist is answered or told. A token alone, stolen off the network, cannot replace the
// program: someone has to be at the desk.
enum Ask : uint8_t { ASK_NONE, ASK_WAITING, ASK_YES, ASK_NO };
constexpr uint32_t ASK_MS = 30000, ARMED_MS = 60000;
static Ask askNow = ASK_NONE;
static uint32_t askAt = 0;                       // when the question was put, or the yes given
static String askWhy;                            // why the last question ended in a no
static bool asking() { return askNow == ASK_WAITING || askNow == ASK_YES; }   // the question, or its yes, on the glass
static void askStart() {
  askNow = ASK_WAITING; askAt = millis(); askWhy = "";
  knocksOver();                                  // taps from before the question never count toward its three
  say("update asked: tap the glass three times within 30 s");
}
static void askEnd(const char* why) {
  askNow = ASK_NO; askWhy = why; lastFrame = -1;
  say("update refused: %s", why);
}
// each pass of the loop: the question runs out, or the yes does
static void askStep(uint32_t now) {
  if (askNow == ASK_WAITING && now - askAt >= ASK_MS) askEnd("no three taps on the glass within 30 s");
  else if (askNow == ASK_YES && now - askAt >= ARMED_MS) askEnd("the yes was given, but no program came within a minute");
}
// the taps of the run under way, for the rings (none once the run has lapsed)
static int askTaps(uint32_t now) { uint32_t k = lastKnock; return k && int32_t(now - k) <= int32_t(KNOCK_GAP_MS) ? min(knocks, 3) : 0; }
static int askLeft(uint32_t now) { return askNow == ASK_WAITING ? int((uint64_t(ASK_MS - min(now - askAt, ASK_MS)) * ask::STEPS + ASK_MS - 1) / ASK_MS) : 0; }
// what the question shows, as a number that changes whenever the drawing does (never a frame of the art's or the clock's)
static int askKey(uint32_t now) { return 0x20000000 | (askNow == ASK_YES ? 1 << 12 : 0) | askTaps(now) << 8 | askLeft(now); }
static bool canvasReady = false;
static void drawAsk(uint32_t now) {
  static uint8_t buf[ask::MAX];
  if (!canvasReady) return;
  int n = ask::screen(buf, askTaps(now), askLeft(now), askNow == ASK_YES);
  cv.rowLo = 0; cv.rowHi = vec::H; cv.play(buf, n);
  cv.anchored = false;
}
// While the question shows: three taps by hand say yes; nothing else from a hand is answered or told. The jolt and
// turn reports (M 1) still go out.
static void reportMotion();
static void askHands() {
  if (triplePending) {
    triplePending = false;
    if (askNow == ASK_WAITING && !tripleGiven) { askNow = ASK_YES; askAt = millis(); lastFrame = -1; say("update confirmed"); }
  }
  tapPending = false; doublePending = false; twistPending = false; shakePending = false; spunPending = false; movedPending = false;
  reportMotion();
}

// ---------- serial ----------
static float slowestDraw = 0;         // the longest any frame took to draw since the last report, in ms
static bool frameLog = false;          // "D 1": report every frame's draw time
static bool turnLog = false;           // "M 1": report every turn it followed
// "K": every instruction frame of the art drawn without the body colour, and a checksum of each printed as
// "k <frame> <crc32>", so a change to the renderer is checked on the board against the one before. Takes minutes.
static void checksumFrames() {
  auto colour = cv.recolour; cv.recolour = nullptr; keeping = false;
  const Src& S = A.srcs[0]; uint32_t n = 0;
  for (uint16_t f = 0; f < A.nFrames; f++) {
    uint32_t o = rd32(S.offsets + 4 * f), kind = o >> 30;
    if (kind == 1) kind = packed::head(S.data + (o & 0x3FFFFFFF)).kind;
    if (kind != 2) continue;
    drawFrame(0, f);
    Serial.printf("k %u %08lx\n", (unsigned)f, (unsigned long)esp_rom_crc32_le(0, (const uint8_t*)fb.getBuffer(), 240 * 240 * 2));
    n++; delay(1);
  }
  cv.recolour = colour; keeping = true; lastFrame = -1;
  say("ok checksummed %lu frames", (unsigned long)n);
}
static void reply() {
  say("ok mode=%s target=%s playing=%s(%s) fps=%.1f frames=%u seqs=%u draw_ms=%.0f band=%d cores=%d split=%d kept=%d heap_kb=%u block_kb=%u psram_kb=%u",
    demo ? "demo" : offline ? "offline" : "direct", A.moodName[target].c_str(), A.name[curSeq].c_str(),
    A.kind[curSeq] == LOOP ? "loop" : A.kind[curSeq] == TRANS ? "transition" : "event", fps, A.nFrames, A.nSeqs, slowestDraw,
    cv.band, drawer ? 2 : 1, split, nKept, unsigned(heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT) / 1024),
    unsigned(heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT) / 1024),
    unsigned(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024));
  slowestDraw = 0;
}
static void setWifi(String a);
static void wifiReport();
static void handleLine(String ln, bool fromNet = false) {
  ln.trim(); if (!ln.length()) return;
  if (fromNet && !netAuthed) return;           // only a paired client's lines come here (pollNet pairs a new one)
  char cmd = ln[0];
  if (cmd == 'w') { if (fromNet) say("err w is USB only"); else setWifi(ln.substring(1)); return; }
  if (cmd == 'W') return wifiReport();
  String arg = ln.substring(1); arg.trim(); arg.toLowerCase();
  heardFromHost();
  if (cmd == 'h') { long s = arg.toInt(); if (s >= 0 && s < 86400) { clockBase = s; clockAt = millis(); } return; }
  if (cmd == 's') {
    if (arg == "demo" || arg == "cycle") { demo = true; demoNext = 0; moodAfter = -1; return reply(); }
    int m = moodIndex(arg);
    if (m < 0) { say("err unknown mood"); return; }
    // repeating the current mood is a no-op, so the bridge can re-assert its mood without
    // restarting the loop or undoing an escalation (alert -> waiting) the board made itself
    // (night is chosen by the bridge, so "s idle" while at night does wake it)
    bool selfEscalated = A.moodName[target] == "waiting" || A.moodName[target] == "longhaul";
    bool same = !demo && (m == target || (selfEscalated && A.base[target] == m));
    demo = false;
    // an act still waiting to play, with none drawn for this mood, would be lost on the way there (the hello when the
    // bridge comes back during the rain): it plays first, and this mood follows it
    if (!same && pendingEvent >= 0 && A.from[pendingEvent] != m && variantFor(pendingEvent, m) < 0) moodAfter = m;
    else if (!same) { moodAfter = -1; setTarget(m); }
    return reply();
  }
  if (cmd == 'e') {
    demo = false;
    if (clockOn()) {                               // an act brings Sage back from a clock that came on by itself, and plays then
      if (!clockByHand && !arg.startsWith("fidget")) { stirred(millis()); actOwed = arg; say("ok after the clock"); return; }
      say("err the clock is showing"); return;
    }
    if (!playEvent(arg)) { say("err unknown event"); return; }
    return reply();
  }
  if (cmd == 'C') {
    if (arg.startsWith("idle")) {
      String v = arg.substring(4); v.trim();
      bool ok = v.length() >= 1 && v.length() <= 3;
      for (unsigned i = 0; i < v.length(); i++) ok = ok && isDigit(v[i]);
      if (!ok || v.toInt() > 240) { say("err use: C idle <minutes, 0 to 240, 0 for never>"); return; }
      clockIdleMin = v.toInt(); clockSave();
      if (!clockIdleMin) stirred(millis());       // never: a screen saver showing goes too
    }
    else if (arg == "a" || arg == "b" || arg == "c") { clockLook = arg[0] - 'a'; clockSave(); }
    else if (arg.length() && arg != "on" && arg != "off" && arg != "1" && arg != "0") { say("err use: C [on|off|a|b|c|idle <minutes>]"); return; }
    else if (!clockReady()) { say("err the art has none of the rain's glyphs: no clock"); return; }
    else {
      bool was = clockWant;
      clockWant = arg.length() ? arg == "on" || arg == "1" : !clockWant; clockByHand = true; idleSince = millis(); idleFidgets = 0;
      if (clockWant && !was && !clockOn()) cutAct();
    }
    return clockReply();
  }
  if (cmd == 'o') {
    int w = 0, a = 0, u = 0;
    sscanf(arg.c_str(), "%d %d %d", &w, &a, &u);
    ovWorking = max(0, w); ovWaiting = max(0, a); ovUnseen = max(0, u); lastFrame = -1;
    say("ok overlay working=%d waiting=%d unseen=%d", ovWorking, ovWaiting, ovUnseen);
    return;
  }
  if (cmd == 'g') { say("ok up=%.2f,%.2f,%.2f lean=%.1f pitch=%.1f turn=%.0f spun=%.0f slide=%.0f move=%.2f,%.2f,%.2f spin=%.0f", (float)upX, (float)upY, (float)upZ, (float)lean, (float)pitch, (float)turn, (float)spinSoFar, (float)slide, (float)linX, (float)linY, (float)linZ, (float)spin); return; }
  if (cmd == 'i') { say("ok imu=%s peak=%.2fg taps=%lu threshold=%.2fg", imuAddr ? "on" : "missing", (float)peakJolt, (unsigned long)tapCount, (float)tapThreshold); return; }
  if (cmd == 'T') { float t = arg.toFloat(); if (t > 0.05f && t < 4) tapThreshold = t; say("ok threshold=%.2fg", (float)tapThreshold); return; }
  if (cmd == 'c') {
    if (arg.startsWith("#")) arg = arg.substring(1);
    if (arg.length() != 6) { say("err bad colour"); return; }
    long c = strtol(arg.c_str(), nullptr, 16);
    goalR = (c >> 16) & 255; goalG = (c >> 8) & 255; goalB = c & 255;
    say("ok colour %06lX", c);
    return;
  }
  if (cmd == 'X') {                                // as if the glass were tapped (for testing)
    if (asking()) { say("err a new program is asking: only a hand on the glass answers it"); return; }
    int n = arg.toInt();
    if (n == 2 || n == 3) knocksGiven(n); else tapPending = true;
    return;
  }
  if (cmd == 'D') { frameLog = arg.toInt() != 0; say("ok framelog=%d", frameLog ? 1 : 0); return; }
  if (cmd == 'M') { turnLog = arg.toInt() != 0; say("ok turnlog=%d", turnLog ? 1 : 0); return; }
  if (cmd == '?') return reply();
  if (cmd == 'K') { if (A.ok) checksumFrames(); return; }
  say("err unknown command");
}
static void pollSerial() {
  static String buf;
  while (Serial.available()) { char ch = Serial.read(); if (ch == '\n' || ch == '\r') { if (buf.length()) handleLine(buf); buf = ""; } else if (buf.length() < 240) buf += ch; }
}

// ---------- Wi-Fi ----------
static void webBegin();                         // below, with the update server
static void wifiBegin() {
  Preferences pr; pr.begin("sage", true);
  wifiSsid = pr.getString("ssid", ""); String pass = pr.getString("pass", "");
  netToken = pr.getString("token", ""); tzRule = pr.getString("tz", "");
  pr.end();
  if (!wifiSsid.length()) { WiFi.mode(WIFI_OFF); Serial.println("wifi not set up"); return; }
  WiFi.mode(WIFI_STA); WiFi.setHostname("sage"); WiFi.setAutoReconnect(true);
  WiFi.begin(wifiSsid.c_str(), pass.c_str());
  if (tzRule.length()) configTzTime(tzRule.c_str(), "pool.ntp.org", "time.apple.com");
  server.begin(); server.setNoDelay(true);
  webBegin();
  wifiStarted = true;
  Serial.printf("wifi joining %s\n", wifiSsid.c_str());
}
// "w <ssid>\t<password>\t<token>\t<tz>" saves and restarts; "w" alone forgets
static void setWifi(String a) {
  if (a.startsWith(" ")) a = a.substring(1);
  Preferences pr; pr.begin("sage", false);
  if (!a.length()) { pr.clear(); pr.end(); say("ok wifi forgotten, restarting"); Serial.flush(); delay(300); ESP.restart(); }
  String f[4]; int n = 0, from = 0;
  for (int i = 0; i <= (int)a.length() && n < 4; i++)
    if (i == (int)a.length() || a[i] == '\t') { f[n++] = a.substring(from, i); from = i + 1; }
  if (n < 3 || !f[0].length() || f[2].length() < 8) { pr.end(); say("err use: w <ssid> TAB <password> TAB <token> [TAB <tz>]"); return; }
  pr.putString("ssid", f[0]); pr.putString("pass", f[1]); pr.putString("token", f[2]);
  if (n >= 4 && f[3].length()) pr.putString("tz", f[3]);
  pr.end();
  say("ok wifi saved ssid=%s, restarting", f[0].c_str()); Serial.flush(); delay(300); ESP.restart();
}
static void wifiReport() {
  if (!wifiStarted) return say("ok wifi=off");
  struct tm t; bool ntp = tzRule.length() && getLocalTime(&t, 0);
  bool up = WiFi.status() == WL_CONNECTED;
  say("ok wifi=%s ssid=%s ip=%s rssi=%d clock=%s client=%s", up ? "connected" : "joining", wifiSsid.c_str(),
      up ? WiFi.localIP().toString().c_str() : "-", up ? WiFi.RSSI() : 0,
      ntp ? "internet" : clockBase >= 0 ? "bridge" : "none", netAuthed && net.connected() ? "paired" : "none");
}
static void pollNet() {
  if (!wifiStarted) return;
  static uint32_t lastCheck = 0; static String buf;
  uint32_t now = millis();
  if (now - lastCheck > 1000) {                // announce sage.local whenever we're on the network
    lastCheck = now;
    bool up = WiFi.status() == WL_CONNECTED;
    if (up && !mdnsUp) { mdnsUp = MDNS.begin("sage"); if (mdnsUp) { MDNS.addService("deskbuddy", "tcp", NET_PORT); Serial.printf("wifi up %s\n", WiFi.localIP().toString().c_str()); } }
    else if (!up && mdnsUp) { MDNS.end(); mdnsUp = false; Serial.println("wifi lost"); }
    // The system's own reconnecting twice left it joining until a restart: down 20 s, it tries again itself, every 20 s.
    static uint32_t downSince = 0, lastTry = 0;
    if (up) downSince = 0;
    else if (!downSince) downSince = now;
    else if (now - downSince > 20000 && now - lastTry > 20000) { lastTry = now; WiFi.reconnect(); Serial.println("wifi trying again"); }
  }
  // A new connection waits beside the paired one: its first line must pair it (newest of those waiting wins), and only
  // then does it replace the paired client. One that says anything else, or nothing for JOIN_MS, is dropped.
  static String joinBuf; static uint32_t joinAt = 0;
  WiFiClient c = server.accept();
  if (c) { if (joining) joining.stop(); joining = c; joining.setNoDelay(true); joinBuf = ""; joinAt = now; }
  if (joining) {
    if (!joining.connected() || now - joinAt > JOIN_MS) { joining.stop(); joining = WiFiClient(); }
    else while (joining.available()) {
      char ch = joining.read();
      if (ch != '\n' && ch != '\r') { if (joinBuf.length() < 240) joinBuf += ch; continue; }
      joinBuf.trim();
      if (!joinBuf.length()) continue;
      if (joinBuf.startsWith("k ") && tokenIs(joinBuf.substring(2))) {
        if (net) net.stop();
        net = joining; joining = WiFiClient(); netAuthed = true; buf = "";
        net.println("ok paired"); heardFromHost();
      } else { joining.println("err pairing"); joining.stop(); joining = WiFiClient(); }
      break;                                     // what follows the pairing line is the paired client's, read below
    }
  }
  if (!net) return;
  if (!net.connected()) { net.stop(); netAuthed = false; return; }
  while (net.available()) {
    char ch = net.read();
    if (ch == '\n' || ch == '\r') { if (buf.length()) handleLine(buf, true); buf = ""; if (!net) return; }
    else if (buf.length() < 240) buf += ch;
  }
}

// ---------- updates over Wi-Fi ----------
static WebServer web(80);
static uint32_t restartAt = 0;
static bool webAuthed() { return tokenIs(web.header("X-Sage-Token")); }
static String hex(const uint8_t* b, int n) { static const char* H = "0123456789abcdef"; String s; for (int i = 0; i < n; i++) { s += H[b[i] >> 4]; s += H[b[i] & 15]; } return s; }
// SHA-256 of the first len bytes of a partition (len 0 = nothing to compare: empty string)
static String partSha(const esp_partition_t* part, size_t len) {
  if (!part || !len || len > part->size) return "";
  mbedtls_sha256_context c; mbedtls_sha256_init(&c); mbedtls_sha256_starts(&c, 0);
  static uint8_t buf[4096];
  for (size_t off = 0; off < len; off += sizeof buf) {
    size_t n = min(sizeof buf, len - off);
    if (esp_partition_read(part, off, buf, n) != ESP_OK) { mbedtls_sha256_free(&c); return ""; }
    mbedtls_sha256_update(&c, buf, n);
  }
  uint8_t out[32]; mbedtls_sha256_finish(&c, out); mbedtls_sha256_free(&c);
  return hex(out, 32);
}
// shown on the glass while an update streams in (drawn straight to the screen: it isn't animating)
static void progress(const char* what, size_t done, size_t total) {
  static uint32_t last = 0;
  if (done && done != total && millis() - last < 150) return;
  last = millis();
  uint16_t cream = lgfx::color565(255, 241, 220);
  if (!done) { tft.fillScreen(TFT_BLACK); tft.setTextColor(cream); tft.setTextDatum(middle_center); tft.drawString(what, 120, 100); tft.drawRect(30, 125, 180, 14, cream); }
  if (total) tft.fillRect(32, 127, int(176.f * min(done, total) / total), 10, cream);
}
static void onInfo() {
  if (!webAuthed()) return web.send(401, "text/plain", "pairing token needed\n");
  const esp_partition_t* running = esp_ota_get_running_partition();
  String j = "{\"running\":\"" + String(running ? running->label : "?") + "\"";
  j += ",\"app_sha\":\"" + partSha(running, web.arg("app_len").toInt()) + "\"";
  j += ",\"art_sha\":\"" + partSha(artPart, web.arg("art_len").toInt()) + "\"";
  j += ",\"art_ok\":" + String(A.ok ? "true" : "false");
  j += ",\"art_room\":" + String(artPart ? artPart->size : 0);
  const esp_partition_t* next = esp_ota_get_next_update_partition(nullptr);
  j += ",\"app_room\":" + String(next ? next->size : 0) + ",\"confirm\":true}\n";
  web.send(200, "application/json", j);
}
// shared by both uploads: the streaming state of the one in progress
static bool upOk = false, upTook = false; static String upErr; static size_t upSize = 0, upErased = 0;
static mbedtls_sha256_context upSha;
static void upFail(const String& e) { if (upOk) { upOk = false; upErr = e; Serial.printf("update failed: %s\n", e.c_str()); } }
static void onAppData() {
  HTTPRaw& r = web.raw();
  if (r.status == RAW_START) {
    upOk = webAuthed(); upErr = upOk ? "" : "pairing token needed"; upTook = false;
    if (!upOk) return;
    if (askNow != ASK_YES || millis() - askAt >= ARMED_MS) {
      upOk = false; upErr = "not confirmed on the device: ask with POST /update/ask, then tap the glass three times"; return;
    }
    askNow = ASK_NONE;                             // the yes is spent on this program
    upSize = web.header("X-Sage-Size").toInt();
    A.ok = false; upTook = true; progress("updating program", 0, upSize);
    if (!Update.begin(upSize ? upSize : UPDATE_SIZE_UNKNOWN)) return upFail(String("begin: ") + Update.errorString());
    if (web.header("X-Sage-MD5").length() == 32) Update.setMD5(web.header("X-Sage-MD5").c_str());
  } else if (r.status == RAW_WRITE && upOk) {
    if (Update.write(r.buf, r.currentSize) != r.currentSize) return upFail(String("write: ") + Update.errorString());
    progress("updating program", r.totalSize, upSize);
  } else if (r.status == RAW_END && upOk) {
    if (!Update.end(true)) return upFail(String("check: ") + Update.errorString());
  } else if (r.status == RAW_ABORTED) { upFail("upload cut short"); Update.abort(); }
}
static void onArtData() {
  HTTPRaw& r = web.raw();
  if (r.status == RAW_START) {
    upOk = webAuthed(); upErr = upOk ? "" : "pairing token needed"; upTook = false;
    if (!upOk) return;
    upSize = web.header("X-Sage-Size").toInt(); upErased = 0;
    if (!artPart || !upSize || upSize > artPart->size) return upFail("art missing size or too big for the partition");
    A.ok = false; upTook = true; progress("updating drawings", 0, upSize);
    mbedtls_sha256_init(&upSha); mbedtls_sha256_starts(&upSha, 0);
  } else if (r.status == RAW_WRITE && upOk) {
    size_t at = r.totalSize - r.currentSize;
    if (at + r.currentSize > upSize) return upFail("more data than X-Sage-Size");
    while (upErased < at + r.currentSize) {        // erase 64 KB blocks just ahead of the data
      size_t n = min<size_t>(0x10000, artPart->size - upErased);
      if (esp_partition_erase_range(artPart, upErased, n) != ESP_OK) return upFail("erase failed");
      upErased += n;
    }
    if (esp_partition_write(artPart, at, r.buf, r.currentSize) != ESP_OK) return upFail("write failed");
    mbedtls_sha256_update(&upSha, r.buf, r.currentSize);
    progress("updating drawings", r.totalSize, upSize);
  } else if (r.status == RAW_END && upOk) {
    uint8_t out[32]; mbedtls_sha256_finish(&upSha, out);
    if (r.totalSize != upSize) return upFail("size mismatch");
    String want = web.header("X-Sage-Sha256"); want.toLowerCase();
    if (want.length() && want != hex(out, 32)) return upFail("sha256 mismatch");
  } else if (r.status == RAW_ABORTED) upFail("upload cut short");
}
static void onUpdateDone() {
  if (upOk) { web.send(200, "text/plain", "ok, restarting\n"); Serial.println("update ok, restarting"); restartAt = millis() + 500; }
  else {
    bool refused = !upTook;                        // turned away before anything was written: nothing changed
    web.send(upErr == "pairing token needed" ? 401 : refused ? 403 : 500, "text/plain", "err " + upErr + "\n");
    if (refused) Serial.printf("update refused: %s\n", upErr.c_str());
    else restartAt = millis() + 500;               // the screen was taken over: start clean
  }
}
// POST /update/ask: the question on the glass; GET /update/ask: where it is
static void onAsk() {
  if (!webAuthed()) return web.send(401, "text/plain", "pairing token needed\n");
  askStart();
  web.send(202, "text/plain", "ok, tap the glass three times within 30 s\n");
}
static void onAskState() {
  if (!webAuthed()) return web.send(401, "text/plain", "pairing token needed\n");
  uint32_t now = millis(), gone = now - askAt;
  static const char* NAME[] = {"none", "waiting", "yes", "no"};
  uint32_t left = askNow == ASK_WAITING ? (ASK_MS - min(gone, ASK_MS)) / 1000 : askNow == ASK_YES ? (ARMED_MS - min(gone, ARMED_MS)) / 1000 : 0;
  String j = String("{\"state\":\"") + NAME[askNow] + "\",\"left\":" + String(left);
  if (askNow == ASK_NO) j += ",\"why\":\"" + askWhy + "\"";
  web.send(200, "application/json", j + "}\n");
}
static bool clipBusy(int si) {
  for (int s : {curSeq, pendingEvent, pendingThen, follow}) if (s >= 0 && A.src[s] == si) return true;
  return false;
}
// Forget a clip: its sequences close up in the list and its memory is freed.
static void dropClip(int si) {
  int w = 0;
  for (int s = 0; s < A.nSeqs; s++) {
    if (A.src[s] == si) continue;
    if (w != s) {
      A.kind[w] = A.kind[s]; A.from[w] = A.from[s]; A.to[w] = A.to[s]; A.src[w] = A.src[s]; A.len[w] = A.len[s]; A.seq[w] = A.seq[s]; A.name[w] = A.name[s];
      if (curSeq == s) curSeq = w;
      if (pendingEvent == s) pendingEvent = w;
      if (pendingThen == s) pendingThen = w;
      if (follow == s) follow = w;
    }
    w++;
  }
  A.nSeqs = w; win.forget(); free(A.srcs[si].own); A.srcs[si] = Src();
}
// Make room by dropping the clip played longest ago; false if there's none it can drop.
static bool dropOldestClip() {
  int old = -1;
  for (int i = 1; i < MAX_SRC; i++) if (A.srcs[i].own && !A.srcs[i].tap && !clipBusy(i) && (old < 0 || int32_t(A.srcs[i].used - A.srcs[old].used) < 0)) old = i;
  if (old < 0) return false;
  say("clip gone %s", A.srcs[old].name.c_str());
  dropClip(old);
  return true;
}
// A clip arrives whole in buf (which we own from here on success). One with a name it already has
// replaces the older one.
static String addClip(uint8_t* buf, size_t size, String name, bool tap) {
  name.toLowerCase();
  if (!name.length()) return "a clip needs a name (X-Sage-Name)";
  for (int i = 1; i < MAX_SRC; i++) if (A.srcs[i].own && A.srcs[i].name == name) {
    if (clipBusy(i)) return "that clip is playing, try again";
    dropClip(i);
  }
  for (;;) {
    int si = -1;
    for (int i = 1; i < MAX_SRC && si < 0; i++) if (!A.srcs[i].own) si = i;
    if (si > 0 && parseArt(buf, size, si)) {
      A.srcs[si].own = buf; A.srcs[si].name = name; A.srcs[si].used = millis(); A.srcs[si].tap = tap;
      Serial.printf("clip %s: %u bytes\n", name.c_str(), (unsigned)size);
      return "";
    }
    if (si > 0) A.srcs[si] = Src();
    if (!dropOldestClip()) return "not a clip it can read";       // with nothing left to drop, the clip itself is the problem
  }
}
static uint8_t* clipBuf = nullptr; static size_t clipSize = 0; static String clipErr;
static void clipFail(const char* e) { clipErr = e; free(clipBuf); clipBuf = nullptr; }
static void onClipData() {
  HTTPRaw& r = web.raw();
  if (r.status == RAW_START) {
    clipFail(""); clipSize = web.header("X-Sage-Size").toInt();
    if (!webAuthed()) return clipFail("pairing token needed");
    if (!A.ok) return clipFail("it has no drawings to add it to");
    if (!clipSize || clipSize > 2 * 1024 * 1024) return clipFail("missing X-Sage-Size, or over 2 MB");
    clipBuf = (uint8_t*)heap_caps_malloc(clipSize, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (!clipBuf) clipFail("out of memory");
  } else if (r.status == RAW_WRITE && clipBuf) {
    size_t at = r.totalSize - r.currentSize;
    if (at + r.currentSize > clipSize) return clipFail("more data than X-Sage-Size");
    memcpy(clipBuf + at, r.buf, r.currentSize);
  } else if (r.status == RAW_END && clipBuf) { if (r.totalSize != clipSize) clipFail("size mismatch"); }
  else if (r.status == RAW_ABORTED) clipFail("upload cut short");
}
static void onClipDone() {
  if (clipBuf) { clipErr = addClip(clipBuf, clipSize, web.header("X-Sage-Name"), web.header("X-Sage-Tap") == "1"); if (clipErr.length()) free(clipBuf); clipBuf = nullptr; }
  if (clipErr.length()) web.send(clipErr == "pairing token needed" ? 401 : 400, "text/plain", "err " + clipErr + "\n");
  else web.send(200, "text/plain", "ok\n");
}
static void webBegin() {
  static const char* keep[] = {"X-Sage-Token", "X-Sage-Size", "X-Sage-MD5", "X-Sage-Sha256", "X-Sage-Name", "X-Sage-Tap"};
  web.collectHeaders(keep, 6);
  web.on("/info", HTTP_GET, onInfo);
  web.on("/update/ask", HTTP_POST, onAsk);
  web.on("/update/ask", HTTP_GET, onAskState);
  web.on("/update/app", HTTP_POST, onUpdateDone, onAppData);
  web.on("/update/art", HTTP_POST, onUpdateDone, onArtData);
  web.on("/clip", HTTP_POST, onClipDone, onClipData);
  web.begin();
}

static void noArtScreen();
static void startImu() {
  if (imuInit()) { xTaskCreatePinnedToCore(imuTask, "imu", 4096, nullptr, 2, nullptr, 0); Serial.println("imu ready"); }
  else Serial.println("imu not found");
}
void setup() {
  Serial.begin(115200);
  pinMode(PIN_BL, OUTPUT); analogWrite(PIN_BL, BL_DAY);
  tft.init(); tft.setRotation(PRISM_MIRROR ? 4 : 0); tft.fillScreen(TFT_BLACK);
  fb.setColorDepth(16); fb.setPsram(false);
  if (!fb.createSprite(240, 240)) { fb.setPsram(true); fb.createSprite(240, 240); }
  cv.fb = (uint16_t*)fb.getBuffer(); cv.recolour = recolour8;
  win.buf = (uint8_t*)heap_caps_calloc(packed::WINDOW + packed::SLACK, 1, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT); win.dec = &inflater;
  canvasReady = allocCanvas();
  if (!canvasReady || !win.buf || !mapArt() || !parseArt(art, artSize, 0)) {
    A.ok = false;
    Serial.println("err art missing or bad (send it: tools/ota.py --art)");
    noArtScreen();
    startImu();                                    // taps, so a new program can still be said yes to
    wifiBegin();                                   // still reachable, so the art can be sent
    return;
  }
  A.ok = true;
  startDrawer();
  void* mem = heap_caps_malloc(sizeof(clockface::Face), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  clockOut = (uint8_t*)heap_caps_malloc(clockface::FRAME_BYTES, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  void* mem2 = heap_caps_malloc(sizeof(clockface::Change), MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  if (mem && clockOut && mem2) { face = new (mem) clockface::Face(); clockface::learn(*face, A.srcs[0].atlas); moving = new (mem2) clockface::Change(); }
  clockLoad();
  allocKept();
  Serial.printf("sage ready: %u moods, %u sequences, %u frames\n", A.nMoods, A.nSeqs, A.nFrames);
  Serial.printf("clock: %d of the rain's %d glyphs in the art\n", face ? face->found : 0, clockcells::RAIN);
  randomSeed(esp_random());
  startImu();
  curMood = target = 0; startSeq(A.loopOf[0]); loopSince = millis();
  playEvent("glyph_form");                         // out of the rain, if the art has it
  wifiBegin();
}

// the jolt and turn reports, with "M 1"
static void reportMotion() {
  if (joltPending) {
    joltPending = false;
    static const char* AS[] = {"ignored", "tap", "move", "handled"};
    if (turnLog) say("jolt g=%.2f ms=%lu tilt=%.0f turn=%.0f rest=%lu ring=%lu as=%s", (float)joltPeak, (unsigned long)joltMs, (float)joltTilt, (float)joltTurn,
                     (unsigned long)joltRest, (unsigned long)joltRing, AS[joltAs % 4]);
  }
  if (turnPending) {
    turnPending = false;
    uint8_t fl = turnFlags;
    if (turnLog) say("turn out=%.0f net=%.0f all=%.0f ms=%lu peak=%.0f moved=%.2f shook=%d spun=%d twist=%d", (float)turnOut, (float)turnNet, (float)turnAll,
                     (unsigned long)turnMs, (float)turnPeak, (float)turnMoved, (fl >> 2) & 1, (fl >> 1) & 1, fl & 1);
  }
}
// What a hand did, answered as Sage or the clock answers it (the question of a new program takes it instead: askHands)
static void hands() {
  if (tapPending) {
    tapPending = false;
    if (!clockOn()) {                              // the clock takes no taps: none is answered, none told
      say("tap");                                  // the bridge decides what a tap means, and its mind what plays
      if (offline) { wokenAt = millis(); playEvent("tap"); }  // on its own, it answers itself, and is awake a while
    }
    bool saver = clockWant && !clockByHand;
    stirred(millis());                             // a clock that came on by itself goes, and the tap is spent on that
    if (saver) knocksOver();                       // and it never counts toward three
  }
  if (doublePending) {
    doublePending = false;
    if (clockWant) {                               // a double tap takes the clock away, however it came on
      clockWant = false; idleSince = millis(); idleFidgets = 0; say("clock off");
      knocksOver();                                // and those knocks never count toward three
    }
  }
  if (triplePending) {
    triplePending = false;
    say("taps 3");
    if (!clockOn() && !clockWant && clockReady()) {  // three taps while Sage shows: the clock, by hand
      cutAct();                                    // the tap's answer cut short
      clockWant = true; clockByHand = true; idleSince = millis(); idleFidgets = 0; say("clock on");
    }
  }
  reportMotion();
  if (twistPending) {
    twistPending = false;
    say("twist %.0f", (float)twistDeg);            // twisted a quarter out and back and let go: the clock's knob
    idleSince = millis(); idleFidgets = 0;
    if (clockReady()) {
      clockWant = !clockWant; clockByHand = true;
      if (clockWant && !clockOn()) cutAct();       // an act playing cut short, as three taps do
      say(clockWant ? "clock on" : "clock off");
    }
  }
  if (shakePending) {
    shakePending = false;
    float secs = shakeSecs;
    say("shake %.1f", secs);                       // the bridge's mind decides: dizzy, loosened into glyphs, or cross
    if (clockWant) { clockWant = false; say("clock off"); }   // a shake takes the clock away, however it came on
    bool sage = !clockOn();                        // with the clock on, the shake does only that
    stirred(millis());
    if (offline && sage) { wokenAt = millis(); playEvent(secs >= 3 ? "glyph_dissolve" : "tap_dizzy"); }
  }
  if (spunPending) {
    spunPending = false;
    say("spun %.1f", (float)spunTurns);            // the bridge's mind decides: dizzy, or cross if overdone
    stirred(millis());
    if (offline) { wokenAt = millis(); playEvent("tap_dizzy"); }
  }
  if (movedPending) {
    movedPending = false;
    float g = movedPeak;
    say("moved %.2f", g);                          // the bridge's mind decides; asleep, it wakes, crosser the harder
    stirred(millis());
    if (offline) {
      bool was = asleep(millis());
      wokenAt = millis();
      if (was) playEvent(g < 0.3f ? "cam_wake" : g < 0.7f ? "tap_dizzy" : "sulk");
    }
  }
}

// No drawings, or none it can read: only the question of a new program shows, over the screen that says so
static void noArtScreen() {
  tft.fillScreen(TFT_BLACK);
  tft.setTextColor(lgfx::color565(255, 241, 220)); tft.setTextDatum(middle_center);
  tft.drawString("no drawings yet", 120, 104); tft.drawString("tools/ota.py --art", 120, 124);
}
static void noArtLoop(uint32_t now) {
  static int shownKey = 0;
  askHands();
  int key = asking() ? askKey(now) : 0;
  if (key == shownKey || (key && !canvasReady)) return;
  if (key) { drawAsk(now); fb.pushSprite(0, 0); } else noArtScreen();
  shownKey = key;
}

void loop() {
  pollSerial();
  pollNet();
  if (wifiStarted) web.handleClient();
  if (restartAt && millis() > restartAt) ESP.restart();
  askStep(millis());
  if (!A.ok) { noArtLoop(millis()); delay(20); return; }
  if (asking()) askHands(); else hands();
  uint32_t now = millis();                         // read after the tap: an act started this pass must not look old
  runDemo(now);
  runOffline(now);
  autoBehaviour(now);
  idleClock(now);
  clockStep(now);
  clockChanging(now);
  backlight(now);

  int32_t age = int32_t(now - seqStart);         // signed: something started after 'now' is age 0, not 49 days
  uint32_t tick = age > 0 ? uint32_t(age) * A.fps / 1000 : 0;
  if (A.kind[curSeq] != LOOP && tick >= A.len[curSeq]) { clockLeft(curSeq, now); settle(A.to[curSeq]); tick = 0; }
  uint32_t pos = A.kind[curSeq] == LOOP ? tick % A.len[curSeq] : min<uint32_t>(tick, A.len[curSeq] - 1);
  uint16_t idx = rd16(A.seq[curSeq] + 2 * pos);
  // fade the body colour toward its goal (~1 s), redrawing as it changes
  static uint32_t lastFade = 0;
  if (now - lastFade >= 30 && (fabsf(goalR - tintR) + fabsf(goalG - tintG) + fabsf(goalB - tintB)) > 1.5f) {
    lastFade = now;
    tintR += (goalR - tintR) * 0.12f; tintG += (goalG - tintG) * 0.12f; tintB += (goalB - tintB) * 0.12f;
    lastFrame = -1;
  }
  static uint32_t lastOverlayTick = 0;
  static int lastAntenna = -1;
  uint32_t overlayTick = now / 100;              // corner extras animate at ~10 fps
  bool asked = asking();                         // the question of a new program covers everything else
  bool ov = !asked && overlayVisible();
  int ant = asked ? -1 : antennaStep(now);       // its antenna at 24 steps a second while a ring goes out
  // While its body answers a tilt or a push it shows its balance (sheet 20) instead of what plays, which goes on
  // underneath; it rolls by the whole picture moving sideways.
  static bool balancing = false; static uint32_t settledAt = 0;
  float l = lean, lv = leanRate, sl = slide, pl = balanceBoth ? (float)pitch : 0, pv = balanceBoth ? (float)pitchRate : 0;
  float tl = balanceTurn ? (float)turn : 0, tv = balanceTurn ? (float)turnRate : 0;
  using motion::POISE_DEG, motion::POISE_DPS, motion::POISE_PX, motion::POISE_TURN, motion::POISE_TURN_DPS;   // the balance a knock is refused in
  if (!clockOn() && balanceSeq >= 0 && (fabsf(l) >= POISE_DEG || fabsf(lv) >= POISE_DPS || fabsf(sl) >= POISE_PX || fabsf(pl) >= POISE_DEG ||
                                        fabsf(pv) >= POISE_DPS || fabsf(tl) >= POISE_TURN || fabsf(tv) >= POISE_TURN_DPS)) {
    balancing = true; settledAt = now;
  } else if (balancing && (clockOn() || now - settledAt > 300)) balancing = false;    // with the clock on, its body does not answer
  uint8_t src = A.src[curSeq];
  if (balancing) {                               // the axis that moves it most (a turn counts half: its range is wider)
    int axis = fabsf(pl) > fabsf(l) ? 1 : 0;
    if (fabsf(tl) / 2 > fmaxf(fabsf(l), fabsf(pl))) axis = 2;
    float a = axis == 0 ? l : axis == 1 ? pl : tl, v = axis == 0 ? lv : axis == 1 ? pv : tv;
    int k = constrain(int(lroundf(a / (axis == 2 ? TURN_DEG : BALANCE_DEG))), -6, 6) + 6, m = v < -40 ? 0 : v > 40 ? 2 : 1;
    src = A.src[balanceSeq]; idx = rd16(A.seq[balanceSeq] + 2 * (axis * 3 * BALANCE_STEPS + 3 * k + m));
  }
  int frame = (src << 16) | idx;
  bool clockShown = clockCovers();
  if (clockShown) { int8_t chars[4]; bool colon; frame = clockNow(now, chars, colon); }
  if (asked) frame = askKey(now);
  static int drawnShift = 0;
  int shift = asked || clockOn() || fabsf(sl) < 2 ? 0 : int(lroundf(sl));
  if (frame != lastFrame || ant != lastAntenna || (ov && overlayTick != lastOverlayTick) || shift != drawnShift) {
    drawnShift = shift;
    lastOverlayTick = overlayTick;
    uint32_t began = micros();
    if (asked) drawAsk(now); else if (clockShown) drawClock(now); else drawFrame(src, idx);
    if (shift) { rollPicture(shift); cv.anchorX += shift * 16; }
    drawAntenna(ant);
    uint32_t took = micros() - began;
    slowestDraw = max(slowestDraw, took / 1000.f);
    if (frameLog) Serial.printf("fd %s %u %lu\n", asked ? "ask" : clockShown ? "clock" : A.name[curSeq].c_str(), asked ? unsigned(askLeft(now)) : clockShown ? unsigned(clockTick(now)) : unsigned(idx), (unsigned long)took);
    if (ov) drawOverlay(now);
    fb.pushSprite(0, 0);
    lastFrame = frame; lastAntenna = ant;
    static uint32_t t0 = now; static int n = 0;
    if (++n, now - t0 >= 2000) { fps = n * 1000.f / (now - t0); n = 0; t0 = now; }
  }
  delay(2);
}
