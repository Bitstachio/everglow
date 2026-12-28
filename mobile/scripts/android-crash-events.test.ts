import { crashEvents } from "./android-crash-events";

const APP = "social.everglow.app";

test("finds a crash and a freeze of the app, without their messages", () => {
  const log = [
    "--------- beginning of events",
    `I/am_crash(  512): [4321,0,${APP},551042630,java.lang.IllegalStateException,smoke@example.test, at /data/user/0,MainActivity.kt,12,0]`,
    `I/am_crash(  512): [4322,0,${APP},551042630,Native crash,Segmentation fault,NULL,0,0]`,
    `I/am_anr  (  512): [0,4323,${APP},551042630,Input dispatching timed out (${APP}/.MainActivity)]`,
  ].join("\n");

  expect(crashEvents(log, APP)).toEqual([["java.lang.IllegalStateException"], ["Native crash"], ["Not responding"]]);
});

test("ignores other programs, also when they name the app", () => {
  const log = [
    `I/am_anr  (  512): [0,900,com.google.android.apps.nexuslauncher,818,Input dispatching timed out, ${APP},1,x]`,
    `I/am_crash(  512): [901,0,com.android.chrome,818,java.lang.Error,${APP},A.java,1,0]`,
    `I/am_crash(  512): [902,0,${APP}.other,818,java.lang.Error,x,A.java,1,0]`,
    `I/am_proc_start(  512): [0,4321,10190,${APP},next-top-activity,{${APP}/.MainActivity}]`,
  ].join("\n");

  expect(crashEvents(log, APP)).toEqual([]);
  expect(crashEvents("", APP)).toEqual([]);
});
