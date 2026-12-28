// Runs in the page before the app: a clock that starts at a fixed moment and can be stopped and moved by hand,
// so two builds can be recorded with the same taps at the same moment.
globalThis.__startClock = (start) => {
  const RealDate = Date;
  const realNow = performance.now.bind(performance);
  const realFrame = requestAnimationFrame.bind(window);
  const realTimeout = setTimeout.bind(window);

  let now = 0;
  let last = realNow();
  let stopped = false;
  let nextId = 1;
  let frames = new Map();
  const timers = new Map();

  performance.now = () => now;
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      if (args.length > 0) super(...args);
      else super(start + now);
    }
    static now() {
      return Math.floor(start + now);
    }
  };

  const addTimer = (run, delay, args, repeat) => {
    const wait = Math.max(0, Number(delay) || 0);
    timers.set(nextId, { run, args, at: now + wait, every: repeat ? Math.max(1, wait) : 0 });
    return nextId++;
  };
  window.setTimeout = (run, delay, ...args) => addTimer(run, delay, args, false);
  window.setInterval = (run, delay, ...args) => addTimer(run, delay, args, true);
  window.clearTimeout = window.clearInterval = (id) => timers.delete(id);
  window.requestAnimationFrame = (run) => {
    frames.set(nextId, run);
    return nextId++;
  };
  window.cancelAnimationFrame = (id) => frames.delete(id);

  // An error in the app must not stop the clock.
  const safely = (run) => {
    try {
      run();
    } catch (error) {
      realTimeout(() => {
        throw error;
      });
    }
  };
  const runTimers = () => {
    for (;;) {
      const due = [...timers].filter(([, timer]) => timer.at <= now).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) return;
      const [id, timer] = due;
      if (timer.every) timer.at = now + timer.every;
      else timers.delete(id);
      safely(() => timer.run(...timer.args));
    }
  };
  const runFrames = () => {
    const current = frames;
    frames = new Map();
    for (const run of current.values()) safely(() => run(now));
  };
  // An animation runs on the browser's clock until it is paused here, so it starts over from 0.
  const holdCss = () => {
    for (const animation of document.getAnimations()) {
      if (animation.playState !== "running") continue;
      animation.pause();
      animation.currentTime = 0;
    }
  };
  const moveCss = (step) => {
    holdCss();
    for (const animation of document.getAnimations()) {
      if (animation.playState !== "paused") continue;
      const end = animation.effect.getComputedTiming().endTime;
      const time = (animation.currentTime ?? 0) + step;
      if (end !== Infinity && time >= end) animation.finish();
      else animation.currentTime = time;
    }
  };
  const turn = () => new Promise((resolve) => realTimeout(resolve, 0));

  const follow = () => {
    const real = realNow();
    if (!stopped) {
      now += real - last;
      runTimers();
      runFrames();
    }
    last = real;
    realFrame(follow);
  };
  realFrame(follow);

  return {
    stop: async () => {
      stopped = true;
      holdCss();
      await turn();
    },
    move: async (ms) => {
      const goal = now + ms;
      while (now < goal - 0.01) {
        const step = Math.min(1000 / 60, goal - now);
        now += step;
        runTimers();
        runFrames();
        moveCss(step);
        await turn();
        await turn();
      }
    },
    settle: async () => {
      for (let i = 0; i < 12; i++) await turn();
      if (stopped) holdCss();
    },
  };
};
