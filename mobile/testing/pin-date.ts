/**
 * Every test in the file or `describe` that calls this starts at `now`, and the clock
 * goes on from there. Timers stay real. For words that depend on today: a date shows
 * its year only when it isn't this one.
 */
export const pinDate = (now: string) => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date(now),
      advanceTimers: true,
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
        "setImmediate",
        "clearImmediate",
        "setInterval",
        "clearInterval",
        "setTimeout",
        "clearTimeout",
      ],
    });
  });
  afterEach(() => {
    jest.useRealTimers();
  });
};
