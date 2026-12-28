import { backgroundWorkDone, trackBackgroundWork } from "./background-work";

describe("background work", () => {
  const deferred = () => {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const settled = async (promise: Promise<unknown>) => {
    let done = false;
    void promise.then(() => (done = true));
    await new Promise((resolve) => setImmediate(resolve));
    return done;
  };

  it("is done at once when nothing runs", async () => {
    await expect(backgroundWorkDone()).resolves.toBeUndefined();
  });

  it("hands the work's result back unchanged", async () => {
    await expect(trackBackgroundWork(Promise.resolve(3))).resolves.toBe(3);
  });

  it("is done only when every piece of work has ended, also work that started meanwhile", async () => {
    const first = deferred();
    const second = deferred();
    void trackBackgroundWork(first.promise.then(() => void trackBackgroundWork(second.promise)));
    const done = backgroundWorkDone();

    first.resolve();
    expect(await settled(done)).toBe(false);

    second.resolve();
    await expect(done).resolves.toBeUndefined();
  });

  it("does not fail when the work fails; the one who started it gets the error", async () => {
    const work = deferred();
    const tracked = trackBackgroundWork(work.promise);
    const done = backgroundWorkDone();

    work.reject(new Error("job failed"));

    await expect(tracked).rejects.toThrow("job failed");
    await expect(done).resolves.toBeUndefined();
  });
});
