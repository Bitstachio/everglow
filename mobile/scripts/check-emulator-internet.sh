#!/usr/bin/env bash
# Checks that the Android emulator has internet, and boots it again once if it
# doesn't. Without it every sign-in fails, in the retry too.
#
# Usage: scripts/check-emulator-internet.sh
# Needs ANDROID_SERIAL and EMULATOR_PORT, which android-emulator-runner sets,
# and EMULATOR_OPTIONS, so the second boot is like the first.
set -euo pipefail

delay="${CHECK_DELAY_SECONDS:-5}"

# Tries a command up to so many times.
wait_for() {
  local tries="$1"
  shift
  for _ in $(seq 1 "$tries"); do
    if "$@"; then return 0; fi
    sleep "$delay"
  done
  return 1
}

# The host is the one Android itself asks whether there is internet. -w limits
# the connecting, -q how long the other side may keep the connection open.
online() { adb shell "nc -w 5 -q 5 connectivitycheck.gstatic.com 443 < /dev/null" > /dev/null 2>&1; }
stopped() { ! pgrep -f -- "-port $EMULATOR_PORT -avd test" > /dev/null; }
booted() { [ "$(adb shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ]; }
has_internet() { wait_for 12 online; }

boot_again() {
  adb emu kill || true
  wait_for 12 stopped || return 1
  # The options are separate words.
  # shellcheck disable=SC2086
  nohup "$ANDROID_HOME/emulator/emulator" -port "$EMULATOR_PORT" -avd test $EMULATOR_OPTIONS > /dev/null 2>&1 &
  # Android-emulator-runner presses this key too: it unlocks the screen.
  wait_for 60 booted && adb shell input keyevent 82
}

if has_internet; then
  echo "The emulator has internet."
  exit 0
fi
echo "::warning::The emulator has no internet. Booting it again once."
if boot_again && has_internet; then
  echo "The emulator has internet after a second boot."
  exit 0
fi
echo "::error::The emulator has no internet, also after a second boot. The app was not tested: this is GitHub's machine, so run the workflow again."
exit 1
