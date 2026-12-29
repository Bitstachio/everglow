import { onlineManager } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { savedLink } from "@/lib/saved-link";
import { missingPicture, networkFailure } from "@/testing/picture-errors";
import { askAgainForBlankImages, gaveUpOnImage, RetryingPhoto } from "./retrying-photo";

afterEach(() => onlineManager.setOnline(true));

const fail = () => fireEvent(screen.getByTestId("preview"), "error", missingPicture());

/** An image that can't be late gives up after its one retry: fail, wait it out, fail again. Needs fake timers. */
const failForGood = async () => {
  await fail();
  expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
  await act(async () => {
    jest.advanceTimersByTime(1500);
  });
  await fail();
};

test("uses the supplied image variant and stable cache identity", async () => {
  await render(<RetryingPhoto testID="preview" uri="https://bucket/thumb.webp" cacheKey="photo:1:thumbnail" />);
  expect(screen.getByTestId("preview").props.source).toEqual([
    {
      uri: "https://bucket/thumb.webp",
      cacheKey: "photo:1:thumbnail",
    },
  ]);
});

test("keeps the link it loads with when the same image is signed again", async () => {
  const photo = (uri: string) => (
    <RetryingPhoto testID="preview" uri={uri} cacheKey="photo:held:thumbnail" fallback={{ uri: `${uri}&full` }} />
  );
  const view = await render(photo("https://bucket/held.webp?first"));
  await view.rerender(photo("https://bucket/held.webp?second"));
  expect(screen.getByTestId("preview").props.source[0].uri).toBe("https://bucket/held.webp?first");
});

test("fades in the first time it is shown, not when it comes back", async () => {
  const photo = <RetryingPhoto testID="preview" uri="file://fade.jpg" transition={150} />;
  const view = await render(photo);
  expect(screen.getByTestId("preview").props.transition).toMatchObject({ duration: 150 });
  await fireEvent(screen.getByTestId("preview"), "display");
  await view.unmount();
  await render(photo);
  expect(screen.getByTestId("preview").props.transition).toBeFalsy();
});

test("retries a missing image after 1.5, 3 and 5 s, then keeps the placeholder, however often its link is re-signed", async () => {
  jest.useFakeTimers();
  const view = await render(
    <RetryingPhoto testID="preview" uri="https://bucket/thumb.webp?v=0" cacheKey="photo:2:thumbnail" />,
  );
  try {
    for (const [index, delay] of [1500, 3000, 5000].entries()) {
      await fail();
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
      // Every list fetch signs the URL anew; that doesn't cut the wait short.
      await view.rerender(
        <RetryingPhoto
          testID="preview"
          uri={`https://bucket/thumb.webp?v=${index + 1}`}
          cacheKey="photo:2:thumbnail"
        />,
      );
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(delay - 1);
      });
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(screen.getByTestId("preview").props.source[0].uri).toBe(`https://bucket/thumb.webp?v=${index + 1}`);
    }
    await fail();
    await view.rerender(
      <RetryingPhoto testID="preview" uri="https://bucket/thumb.webp?refreshed" cacheKey="photo:2:thumbnail" />,
    );
    await act(async () => {
      jest.advanceTimersByTime(60000);
    });
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
  } finally {
    await view.unmount();
    jest.useRealTimers();
  }
});

test("a frame that remounts doesn't ask again for an image known to be missing", async () => {
  jest.useFakeTimers();
  const photo = (uri: string) => <RetryingPhoto testID="preview" uri={uri} cacheKey="photo:3:thumbnail" />;
  try {
    let view = await render(photo("https://bucket/thumb.webp?a"));
    for (const delay of [1500, 3000, 5000]) {
      await fail();
      await act(async () => {
        jest.advanceTimersByTime(delay);
      });
    }
    await fail();
    await view.unmount();

    // Scrolled away and back, after a refresh signed a new URL.
    view = await render(photo("https://bucket/thumb.webp?b"));
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
    await view.unmount();

    // Another image keeps its own attempts.
    view = await render(
      <RetryingPhoto testID="preview" uri="https://bucket/other.webp" cacheKey="photo:4:thumbnail" />,
    );
    expect(screen.getByTestId("preview")).toBeOnTheScreen();
    await view.unmount();
  } finally {
    jest.useRealTimers();
  }
});

test("cancels a pending retry when its frame unmounts", async () => {
  jest.useFakeTimers();
  const view = await render(<RetryingPhoto testID="preview" uri="https://bucket/unkeyed.webp" />);
  const schedule = jest.spyOn(globalThis, "setTimeout");
  const cancel = jest.spyOn(globalThis, "clearTimeout");
  try {
    await fail();
    const retryIndex = schedule.mock.calls.findIndex((call) => call[1] === 1500);
    expect(retryIndex).toBeGreaterThanOrEqual(0);
    const retry = schedule.mock.results[retryIndex].value;
    await view.unmount();
    expect(cancel).toHaveBeenCalledWith(retry);
  } finally {
    schedule.mockRestore();
    cancel.mockRestore();
    jest.useRealTimers();
  }
});

describe("fallback", () => {
  const original = (id: string) => ({ uri: `https://bucket/${id}.jpg`, cacheKey: `photo:${id}:original` });

  /** Fails the quick tries of a late image, after which its fallback shows. Needs fake timers. */
  const failQuickTries = async () => {
    for (const delay of [1500, 3000, 5000]) {
      await fail();
      // Waiting for a late thumbnail doesn't download the photo meanwhile.
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(delay);
      });
    }
    await fail();
  };

  const sources = () => screen.getAllByTestId("preview").map((photo) => photo.props.source);
  const found = () => fireEvent(late()!, "load", { nativeEvent: { source: { width: 1, height: 1 } } });
  const late = () => screen.queryByTestId("preview-late", { includeHiddenElements: true });
  const failLate = () => fireEvent(late()!, "error", missingPicture());

  test("a late image shows the fallback after its quick tries, and is asked for again out of sight", async () => {
    jest.useFakeTimers();
    const view = await render(
      <RetryingPhoto
        testID="preview"
        uri="https://bucket/a.webp"
        cacheKey="photo:a:thumbnail"
        fallback={original("a")}
      />,
    );
    try {
      await failQuickTries();
      expect(screen.getByTestId("preview").props.source).toEqual([original("a")]);
      expect(screen.getByTestId("preview").props.priority).toBe("low");
      // Each later try waits longer, with the fallback on screen throughout.
      for (const delay of [10_000, 20_000, 30_000, 60_000]) {
        expect(late()).not.toBeOnTheScreen();
        await act(async () => {
          jest.advanceTimersByTime(delay - 1);
        });
        expect(late()).not.toBeOnTheScreen();
        await act(async () => {
          jest.advanceTimersByTime(1);
        });
        expect(late()!.props.source).toEqual([{ uri: "https://bucket/a.webp", cacheKey: "photo:a:thumbnail" }]);
        expect(late()!.props.style).toMatchObject({ opacity: 0, position: "absolute" });
        await failLate();
        expect(screen.getByTestId("preview").props.source).toEqual([original("a")]);
      }
      // About two minutes in, it is given up on for the session; the viewer then opens the original.
      await act(async () => {
        jest.advanceTimersByTime(10 * 60_000);
      });
      expect(late()).not.toBeOnTheScreen();
      expect(gaveUpOnImage("photo:a:thumbnail")).toBe(true);
      expect(screen.getByTestId("preview").props.source).toEqual([original("a")]);
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });

  test("a thumbnail that turns up 25 s in replaces the fallback, and stays", async () => {
    jest.useFakeTimers();
    const photo = (uri: string) => (
      <RetryingPhoto testID="preview" uri={uri} cacheKey="photo:a2:thumbnail" fallback={original("a2")} />
    );
    let view = await render(photo("https://bucket/a2.webp?a"));
    try {
      // Fails at 0, 1.5, 4.5 and 9.5 s, then shows the original.
      await failQuickTries();
      expect(screen.getByTestId("preview").props.source).toEqual([original("a2")]);
      // Asked for again at 19.5 s: not there yet.
      await act(async () => {
        jest.advanceTimersByTime(10_000);
      });
      await failLate();
      // And at 39.5 s: there.
      await act(async () => {
        jest.advanceTimersByTime(20_000);
      });
      await found();
      // The original stays under the thumbnail until the thumbnail is on screen.
      expect(sources()).toEqual([
        [original("a2")],
        [{ uri: "https://bucket/a2.webp?a", cacheKey: "photo:a2:thumbnail" }],
      ]);
      expect(late()).not.toBeOnTheScreen();
      const thumbnail = screen.getAllByTestId("preview")[1]!;
      await fireEvent(thumbnail, "display");
      expect(sources()).toEqual([[{ uri: "https://bucket/a2.webp?a", cacheKey: "photo:a2:thumbnail" }]]);
      // The same view as before, so nothing reloads.
      expect(screen.getByTestId("preview")).toBe(thumbnail);
      // The viewer can open the screen-sized copy, and a remount goes straight to the thumbnail.
      expect(gaveUpOnImage("photo:a2:thumbnail")).toBe(false);
      await view.unmount();
      view = await render(photo("https://bucket/a2.webp?b"));
      expect(screen.getByTestId("preview").props.source).toEqual([
        { uri: "https://bucket/a2.webp?b", cacheKey: "photo:a2:thumbnail" },
      ]);
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });

  test("a thumbnail that loads out of sight but fails on screen doesn't start its tries over", async () => {
    jest.useFakeTimers();
    const view = await render(
      <RetryingPhoto
        testID="preview"
        uri="https://bucket/a4.webp"
        cacheKey="photo:a4:thumbnail"
        fallback={original("a4")}
      />,
    );
    try {
      await failQuickTries();
      const fallback = screen.getByTestId("preview");
      // Every later try loads out of sight, then fails on screen.
      for (const delay of [10_000, 20_000, 30_000, 60_000]) {
        await act(async () => {
          jest.advanceTimersByTime(delay);
        });
        await found();
        await fireEvent(screen.getAllByTestId("preview")[1]!, "error", missingPicture());
        expect(sources()).toEqual([[original("a4")]]);
      }
      // Still capped at about two minutes, with the same original on screen throughout.
      expect(gaveUpOnImage("photo:a4:thumbnail")).toBe(true);
      await act(async () => {
        jest.advanceTimersByTime(10 * 60_000);
      });
      expect(late()).not.toBeOnTheScreen();
      expect(screen.getByTestId("preview")).toBe(fallback);
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });

  test("a late image whose frame remounts carries on where it was, with the fallback showing", async () => {
    jest.useFakeTimers();
    const photo = (
      <RetryingPhoto
        testID="preview"
        uri="https://bucket/a3.webp"
        cacheKey="photo:a3:thumbnail"
        fallback={original("a3")}
      />
    );
    let view = await render(photo);
    try {
      await failQuickTries();
      await view.unmount();
      view = await render(photo);
      expect(screen.getByTestId("preview").props.source).toEqual([original("a3")]);
      // Asked for at once: nothing waits on a frame that wasn't mounted.
      expect(late()).toBeOnTheScreen();
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });

  test("an image that can't be late is tried once more, then goes to the fallback", async () => {
    jest.useFakeTimers();
    const view = await render(
      <RetryingPhoto
        testID="preview"
        uri="https://bucket/b.webp"
        cacheKey="photo:b:thumbnail"
        fallback={original("b")}
        mayBeLate={false}
      />,
    );
    try {
      await fail();
      // One failure can be an expired link or a dropped request: the photo isn't downloaded for it.
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      expect(screen.getByTestId("preview").props.source).toEqual([
        { uri: "https://bucket/b.webp", cacheKey: "photo:b:thumbnail" },
      ]);

      await fail();
      expect(screen.getByTestId("preview").props.source).toEqual([original("b")]);
      // The full photo is decoded at the preview's size.
      expect(screen.getByTestId("preview").props.enforceEarlyResizing).toBe(true);
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });

  test("a second try that loads keeps the image, with a re-signed link", async () => {
    jest.useFakeTimers();
    const photo = (uri: string) => (
      <RetryingPhoto
        testID="preview"
        uri={uri}
        cacheKey="photo:b2:thumbnail"
        fallback={original("b2")}
        mayBeLate={false}
      />
    );
    const view = await render(photo("https://bucket/b2.webp?expired"));
    try {
      await fail();
      await view.rerender(photo("https://bucket/b2.webp?fresh"));
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      expect(screen.getByTestId("preview").props.source).toEqual([
        { uri: "https://bucket/b2.webp?fresh", cacheKey: "photo:b2:thumbnail" },
      ]);
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });

  test("with no image link, shows the fallback straight away and never asks for the image", async () => {
    jest.useFakeTimers();
    const view = await render(<RetryingPhoto testID="preview" cacheKey="photo:c:thumbnail" fallback={original("c")} />);
    try {
      expect(screen.getByTestId("preview").props.source).toEqual([original("c")]);
      await act(async () => {
        jest.advanceTimersByTime(10 * 60_000);
      });
      expect(screen.getByTestId("preview").props.source).toEqual([original("c")]);
      expect(late()).not.toBeOnTheScreen();
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });

  test("stays on the fallback when the preview remounts or the image is re-signed", async () => {
    const photo = (uri: string) => (
      <RetryingPhoto
        testID="preview"
        uri={uri}
        cacheKey="photo:d:thumbnail"
        fallback={original("d")}
        mayBeLate={false}
      />
    );
    jest.useFakeTimers();
    try {
      let view = await render(photo("https://bucket/d.webp?a"));
      await failForGood();
      // A refetch signs the thumbnail anew; it isn't asked for again, so the preview doesn't swap.
      await view.rerender(photo("https://bucket/d.webp?b"));
      expect(screen.getByTestId("preview").props.source).toEqual([original("d")]);
      await view.unmount();

      view = await render(photo("https://bucket/d.webp?c"));
      expect(screen.getByTestId("preview").props.source).toEqual([original("d")]);
      await view.unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  test("leaves the parent's placeholder when the fallback fails too", async () => {
    jest.useFakeTimers();
    const view = await render(
      <RetryingPhoto
        testID="preview"
        uri="https://bucket/e.webp"
        cacheKey="photo:e:thumbnail"
        fallback={original("e")}
        mayBeLate={false}
      />,
    );
    try {
      await failForGood();
      expect(screen.getByTestId("preview").props.source).toEqual([original("e")]);
      // The photo exists, so its failure is likely a dropped connection: it is retried like any image.
      for (const delay of [1500, 3000, 5000]) {
        await fail();
        expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
        await act(async () => {
          jest.advanceTimersByTime(delay);
        });
        expect(screen.getByTestId("preview").props.source).toEqual([original("e")]);
      }
      await fail();
      await act(async () => {
        jest.advanceTimersByTime(60000);
      });
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });
});

describe("asking again", () => {
  const original = { uri: "https://bucket/full.jpg", cacheKey: "photo:again:original" };
  const preview = (id: string) => (
    <RetryingPhoto
      testID="preview"
      uri={`https://bucket/${id}.webp`}
      cacheKey={`photo:${id}:thumbnail`}
      fallback={original}
      mayBeLate={false}
    />
  );
  const failFallbackForGood = async () => {
    for (const delay of [1500, 3000, 5000]) {
      await fail();
      await act(async () => {
        jest.advanceTimersByTime(delay);
      });
    }
    await fail();
  };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test("starts with the image itself when neither it nor its fallback loaded", async () => {
    const view = await render(preview("again"));
    await failForGood();
    await failFallbackForGood();
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();

    await act(async () => askAgainForBlankImages());

    expect(screen.getByTestId("preview").props.source[0].uri).toBe("https://bucket/again.webp");
    await view.unmount();
  });

  test("counts for images scrolled out of sight too", async () => {
    const view = await render(<RetryingPhoto testID="preview" uri="https://bucket/away.webp" mayBeLate={false} />);
    await failForGood();
    await view.unmount();

    askAgainForBlankImages();
    const back = await render(<RetryingPhoto testID="preview" uri="https://bucket/away.webp" mayBeLate={false} />);

    expect(screen.getByTestId("preview")).toBeOnTheScreen();
    await back.unmount();
  });

  test("leaves a fallback on screen alone", async () => {
    const view = await render(preview("kept"));
    await failForGood();
    await fireEvent(screen.getByTestId("preview"), "display");

    await act(async () => askAgainForBlankImages());

    expect(screen.getByTestId("preview").props.source).toEqual([original]);
    await view.unmount();
  });

  test("leaves a fallback on screen alone when the viewer gave up on the image too", async () => {
    const viewer = await render(
      <RetryingPhoto
        testID="preview"
        uri="https://bucket/both.webp"
        cacheKey="photo:both:thumbnail"
        mayBeLate={false}
      />,
    );
    await failForGood();
    await viewer.unmount();
    const view = await render(preview("both"));
    await fireEvent(screen.getByTestId("preview"), "display");

    await act(async () => askAgainForBlankImages());

    expect(screen.getByTestId("preview").props.source).toEqual([original]);
    await view.unmount();
  });
});

describe("on a bad network", () => {
  const original = (id: string) => ({ uri: `https://bucket/${id}.jpg`, cacheKey: `photo:${id}:original` });
  const tile = (id: string, mayBeLate = false) => (
    <RetryingPhoto
      testID="preview"
      uri={`https://bucket/${id}.webp`}
      cacheKey={`photo:${id}:thumbnail`}
      fallback={original(id)}
      mayBeLate={mayBeLate}
    />
  );
  const failNetwork = () => fireEvent(screen.getByTestId("preview"), "error", networkFailure());
  const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
  const shownUri = () => screen.getByTestId("preview").props.source[0].uri;

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test.each([
    ["an old photo", false],
    ["a new photo", true],
  ])("%s never loads its original instead, and is asked for again ever more slowly", async (name, mayBeLate) => {
    const id = name.replaceAll(" ", "-");
    const view = await render(tile(id, mayBeLate));
    for (const delay of [1500, 3000, 5000, 10_000, 20_000, 30_000, 60_000, 60_000]) {
      await failNetwork();
      await wait(delay - 1);
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
      await wait(1);
      expect(shownUri()).toBe(`https://bucket/${id}.webp`);
    }
    expect(gaveUpOnImage(`photo:${id}:thumbnail`)).toBe(false);
    await view.unmount();
  });

  test("still loads the original once the storage says that the image isn't there", async () => {
    const view = await render(tile("net-then-missing"));
    await failNetwork();
    await wait(1500);
    await failForGood();
    expect(shownUri()).toBe("https://bucket/net-then-missing.jpg");
    await view.unmount();
  });

  test("an image the viewer couldn't load doesn't bring the original to its tile", async () => {
    const viewer = await render(
      <RetryingPhoto testID="preview" uri="https://bucket/net-viewer.webp" cacheKey="photo:net-viewer:thumbnail" />,
    );
    for (const delay of [1500, 3000, 5000]) {
      await failNetwork();
      await wait(delay);
    }
    await failNetwork();
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
    await viewer.unmount();

    const view = await render(tile("net-viewer"));
    expect(shownUri()).toBe("https://bucket/net-viewer.webp");
    await view.unmount();
  });

  test("a pull to refresh asks at once", async () => {
    const view = await render(tile("net-pull"));
    for (const delay of [1500, 3000, 5000, 10_000]) {
      await failNetwork();
      await wait(delay);
    }
    await failNetwork();
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
    await act(async () => askAgainForBlankImages());
    expect(shownUri()).toBe("https://bucket/net-pull.webp");
    await view.unmount();
  });
});

describe("when the phone reconnects", () => {
  const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
  const failNetwork = () => fireEvent(screen.getByTestId("preview"), "error", networkFailure());
  const reconnect = async () => {
    await act(async () => onlineManager.setOnline(false));
    await act(async () => onlineManager.setOnline(true));
  };
  const original = (id: string) => ({ uri: `https://bucket/${id}.jpg`, cacheKey: `photo:${id}:original` });

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test("a tile in a long wait asks at once, and its waits start from the beginning", async () => {
    const view = await render(
      <RetryingPhoto
        testID="preview"
        uri="https://bucket/back.webp"
        cacheKey="photo:back:thumbnail"
        fallback={original("back")}
      />,
    );
    for (const delay of [1500, 3000, 5000, 10_000, 20_000, 30_000]) {
      await failNetwork();
      await wait(delay);
    }
    await failNetwork();
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();

    await reconnect();

    expect(screen.getByTestId("preview").props.source[0].uri).toBe("https://bucket/back.webp");
    await failNetwork();
    await wait(1500);
    expect(screen.getByTestId("preview")).toBeOnTheScreen();
    await view.unmount();
  });

  test("a photo with only an original is asked for again after it was given up on", async () => {
    const view = await render(
      <RetryingPhoto testID="preview" cacheKey="photo:heic:thumbnail" fallback={original("heic")} />,
    );
    for (const delay of [1500, 3000, 5000]) {
      await failNetwork();
      await wait(delay);
    }
    await failNetwork();
    await wait(60_000);
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();

    await reconnect();

    // With all its tries: the first of them is followed by another.
    for (const delay of [1500, 3000, 5000]) {
      await failNetwork();
      await wait(delay);
    }
    expect(screen.getByTestId("preview").props.source).toEqual([original("heic")]);
    await view.unmount();
  });

  test("a picture that loaded after a failure stays as it is", async () => {
    const view = await render(
      <RetryingPhoto testID="preview" cacheKey="photo:steady:thumbnail" fallback={original("steady")} />,
    );
    await failNetwork();
    await wait(1500);
    const photo = screen.getByTestId("preview");
    await fireEvent(photo, "display");

    await reconnect();

    // The same view: a new one would make the picture blink.
    expect(screen.getByTestId("preview")).toBe(photo);
    await view.unmount();
  });

  test("an image the storage doesn't have yet keeps its wait, and one it never had stays given up on", async () => {
    const view = await render(
      <RetryingPhoto testID="preview" uri="https://bucket/none.webp" cacheKey="photo:none:thumbnail" />,
    );
    for (const delay of [1500, 3000, 5000]) {
      await fail();
      await reconnect();
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
      await wait(delay);
    }
    await fail();
    await reconnect();
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
    await view.unmount();
  });
});

describe("a refused link", () => {
  const NOW = new Date("2026-12-28T12:00:00Z");
  const EXPIRED = "20261228T114000Z";
  const FRESH = "20261228T115900Z";
  const link = (file: string, signedAt: string) =>
    `https://bucket/${file}?X-Amz-Date=${signedAt}&X-Amz-Expires=900&X-Amz-Signature=${signedAt}`;
  const tile = (id: string, signedAt: string) => (
    <RetryingPhoto
      testID="preview"
      uri={link(`${id}.webp`, signedAt)}
      cacheKey={`photo:${id}:thumbnail`}
      fallback={{ uri: link(`${id}.jpg`, signedAt), cacheKey: `photo:${id}:original` }}
      mayBeLate={false}
    />
  );
  const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
  const shownUri = () => screen.getByTestId("preview").props.source[0].uri;

  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  test("that has expired never brings the original, and the renewed one loads the image", async () => {
    const view = await render(tile("old-link", EXPIRED));
    for (const delay of [1500, 3000, 5000]) {
      await fail();
      await wait(delay);
      expect(shownUri()).toBe(link("old-link.webp", EXPIRED));
    }
    // The list is signed again while the last try is still under way: that try is judged by its own link.
    await view.rerender(tile("old-link", FRESH));
    await fail();
    await wait(10_000);
    expect(shownUri()).toBe(link("old-link.webp", FRESH));
    expect(gaveUpOnImage("photo:old-link:thumbnail")).toBe(false);
    await view.unmount();
  });

  test("that is still valid means that the image isn't there, even if the list keeps that link", async () => {
    const view = await render(tile("no-thumbnail", FRESH));
    await failForGood();
    expect(shownUri()).toBe(link("no-thumbnail.jpg", FRESH));
    await view.unmount();
  });

  test("counts once another link was refused before it, for a phone whose clock is ahead", async () => {
    const renewed = "20261228T114400Z";
    const view = await render(tile("clock", EXPIRED));
    await fail();
    await view.rerender(tile("clock", renewed));
    await wait(1500);
    await failForGood();
    expect(shownUri()).toBe(link("clock.jpg", renewed));
    await view.unmount();
  });

  test("counts at once when the answer is a 404", async () => {
    const view = await render(tile("not-found", EXPIRED));
    await fireEvent(screen.getByTestId("preview"), "error", missingPicture(404));
    await wait(1500);
    await fireEvent(screen.getByTestId("preview"), "error", missingPicture(404));
    expect(shownUri()).toBe(link("not-found.jpg", EXPIRED));
    await view.unmount();
  });

  test("doesn't use up the tries of a photo with only an original", async () => {
    const photo = (signedAt: string) => (
      <RetryingPhoto
        testID="preview"
        cacheKey="photo:heic-link:thumbnail"
        fallback={{ uri: link("heic-link.heic", signedAt), cacheKey: "photo:heic-link:original" }}
      />
    );
    const view = await render(photo(EXPIRED));
    for (const delay of [1500, 3000, 5000, 10_000]) {
      await fail();
      await wait(delay);
    }
    await fail();
    await view.rerender(photo(FRESH));
    await wait(20_000);
    expect(shownUri()).toBe(link("heic-link.heic", FRESH));
    await view.unmount();
  });
});

describe("without a network", () => {
  const original = { uri: "https://bucket/original.jpg", cacheKey: "photo:20:original" };

  test("a photo from the list saved on the phone waits for its link, also with a network, and isn't given up on", async () => {
    const photo = (uri: string) => (
      <RetryingPhoto testID="preview" uri={uri} cacheKey="photo:21:thumbnail" fallback={original} mayBeLate={false} />
    );
    const view = await render(photo(savedLink("21/thumbnail")));
    await fail();
    expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
    expect(gaveUpOnImage("photo:21:thumbnail")).toBe(false);

    await view.rerender(photo("https://bucket/21.webp"));
    expect(screen.getByTestId("preview").props.source).toEqual([
      { uri: "https://bucket/21.webp", cacheKey: "photo:21:thumbnail" },
    ]);
  });

  test("a failed load isn't counted: the same image is asked for again once the network is back", async () => {
    const view = await render(
      <RetryingPhoto
        testID="preview"
        uri="https://bucket/thumb.webp"
        cacheKey="photo:20:thumbnail"
        fallback={original}
        mayBeLate={false}
      />,
    );
    jest.useFakeTimers();
    try {
      await act(async () => onlineManager.setOnline(false));
      await fail();
      // The parent's placeholder shows meanwhile, and the full photo is not asked for.
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();

      await act(async () => onlineManager.setOnline(true));

      expect(screen.getByTestId("preview").props.source).toEqual([
        { uri: "https://bucket/thumb.webp", cacheKey: "photo:20:thumbnail" },
      ]);
      // Online again, failures count as before: an older photo goes to the original after its one retry.
      await failForGood();
      expect(screen.getByTestId("preview").props.source).toEqual([original]);
    } finally {
      await view.unmount();
      jest.useRealTimers();
    }
  });

  test("giving up on a fallback doesn't blank the same photo where it is asked for on purpose", async () => {
    jest.useFakeTimers();
    const own = { uri: "https://bucket/own.jpg", cacheKey: "photo:22:original" };
    const view = await render(<RetryingPhoto testID="preview" cacheKey="photo:22:thumbnail" fallback={own} />);
    try {
      // The fallback uses up its tries.
      for (const delay of [1500, 3000, 5000]) {
        await fail();
        await act(async () => {
          jest.advanceTimersByTime(delay);
        });
      }
      await fail();
      expect(screen.queryByTestId("preview")).not.toBeOnTheScreen();
      await view.unmount();

      // The viewer, or a report, loads the photo itself under the same cache key.
      const viewer = await render(<RetryingPhoto testID="preview" {...own} />);
      expect(screen.getByTestId("preview").props.source).toEqual([own]);
      await viewer.unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  test("a preview that remounts while offline asks again, since nothing was learned about its image", async () => {
    const photo = <RetryingPhoto testID="preview" uri="https://bucket/thumb.webp" cacheKey="photo:21:thumbnail" />;
    let view = await render(photo);
    await act(async () => onlineManager.setOnline(false));
    await fail();
    await view.unmount();

    view = await render(photo);

    expect(screen.getByTestId("preview")).toBeOnTheScreen();
    await view.unmount();
  });
});
