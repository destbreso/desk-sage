// Prints the question a new program asks on the glass (firmware/src/ask.h) for every state it can show, so
// emulator/tests/ask.test.mjs can compare it with emulator/ask.mjs byte for byte.
// stdout, one line a state: "<taps> <left> <yes> <the bytes in hex>"
#include <cstdio>
#include "ask.h"

int main() {
  uint8_t buf[ask::MAX];
  for (int yes = 0; yes < 2; yes++)
    for (int taps = -1; taps <= 4; taps++)
      for (int left = -1; left <= ask::STEPS + 1; left++) {
        int n = ask::screen(buf, taps, left, yes);
        printf("%d %d %d ", taps, left, yes);
        for (int i = 0; i < n; i++) printf("%02x", buf[i]);
        printf("\n");
      }
}
