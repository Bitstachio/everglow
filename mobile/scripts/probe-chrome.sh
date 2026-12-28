#!/usr/bin/env bash
# Temporary: shows when Chrome's welcome page appears. Removed before review.
flags=/data/local/tmp/chrome-command-line
running() { echo "PROBE $1: chrome pid $(adb shell pidof com.android.chrome | tr -d '\r')"; }
write_flags() { adb shell "echo 'chrome --disable-fre --no-default-browser-check --no-first-run' > $flags && chmod 644 $flags"; }
open_tab() {
  adb shell am start -a android.intent.action.VIEW -d https://example.com --esn android.support.customtabs.extra.SESSION -p com.android.chrome > /dev/null
  for _ in $(seq 1 12); do
    sleep 3
    adb shell uiautomator dump /sdcard/probe.xml > /dev/null 2>&1
    seen="$(adb shell cat /sdcard/probe.xml | grep -oE 'Welcome to Chrome|Use without an account|Example Domain' | sort -u | paste -sd, -)"
    [ -n "$seen" ] && break
  done
  running "$1"
  echo "PROBE $1: on screen: ${seen:-none of the texts}"
  adb shell input keyevent HOME
}
echo "PROBE uptime $(adb shell cat /proc/uptime)"
running "as after boot, before the file is written"
adb shell logcat -b events -d -v time -s am_proc_start am_proc_died am_kill | grep 'com.android.chrome'
adb shell dumpsys package com.android.chrome | grep -m1 versionName
adb shell rm -f "$flags"
adb shell pm clear com.android.chrome
open_tab "1 no file"
write_flags
open_tab "2 file written while chrome runs"
adb shell am force-stop com.android.chrome
open_tab "3 same file, chrome stopped first"
adb shell rm -f "$flags"
adb shell pm clear com.android.chrome
running "4 before the tests, file removed"
exit 0
