import "../../testing/native-mocks";
import { act, fireEvent, render, screen, userEvent, within } from "@testing-library/react-native";
import { Dimensions, PixelRatio, Platform } from "react-native";
// Whether the phone has a network, which it tells React Query.
// eslint-disable-next-line no-restricted-imports
import { onlineManager } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { State } from "react-native-gesture-handler";
import { fireGestureHandler, getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import { getAnimatedStyle } from "react-native-reanimated";
import { formatEventMoment } from "../../lib/event-clock";
import { buildPhoto } from "../../testing/fixtures";
import { giveUpOnImage } from "@/components/ui/retrying-photo";
import { overModals } from "@/lib/phone-sheet";
import { PhotoViewer } from "./photo-viewer";
import { PAGE_GAP, zoomedSize } from "./paging";

// iOS keeps the closing modal's contents mounted until its native fade ends.
// The default Jest mock removes them as soon as visible becomes false.
// Wi-Fi: the original waits for a zoom there too.
jest.mock("@react-native-community/netinfo", () => ({
  fetch: async () => ({ type: "wifi", details: { isConnectionExpensive: false } }),
}));

jest.mock("react-native/Libraries/Modal/Modal", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    __esModule: true,
    default: ({ visible, children, ...rest }: import("react-native").ModalProps) => (
      <View {...rest} {...{ visible }} accessibilityElementsHidden={!visible}>
        {children}
      </View>
    ),
  };
});

// An empty copy link leaves the thumbnail and the original, which these follow; the copy has its own tests below.
const props = (): ComponentProps<typeof PhotoViewer> => {
  const frame = {
    photo: buildPhoto({ displayUrl: "" }),
    number: 1,
    by: "You",
    uploader: null,
    deleted: false,
    isNew: false,
  };
  return {
    frame,
    canDelete: false,
    isOwn: true,
    frames: [frame],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    busy: false,
    notice: null,
    progressLabel: "Preparing photos",
    unsavedCount: 0,
    onRetrySave: jest.fn(),
    onDismissUnsaved: jest.fn(),
    onShare: jest.fn(),
    onMove: jest.fn(),
    onLoadMore: jest.fn(),
    hasMore: false,
    deleteTargets: null,
    onClose: jest.fn(),
    onRetry: jest.fn().mockResolvedValue(undefined),
    onSave: jest.fn(),
    onDelete: jest.fn(),
    onCancelDelete: jest.fn(),
    onConfirmDelete: jest.fn(),
    blocking: null,
    onCancelBlock: jest.fn(),
    onConfirmBlock: jest.fn(),
  };
};

const stride = Dimensions.get("window").width + PAGE_GAP;
const roll = (count: number) =>
  Array.from({ length: count }, (_, page) => ({
    photo: buildPhoto({
      id: `photo-${page + 1}`,
      url: `https://cdn.example.com/photo-${page + 1}.jpg`,
      thumbnailUrl: `https://cdn.example.com/photo-${page + 1}-thumb.webp`,
      displayUrl: "",
    }),
    number: page + 1,
    by: "You",
    uploader: null,
    deleted: false,
    isNew: false,
  }));

/** Renders the viewer with fake timers and lets the pager's UI-thread reactions start. */
const renderPager = async (input: ComponentProps<typeof PhotoViewer>) => {
  jest.useFakeTimers();
  const view = await render(<PhotoViewer {...input} />);
  await act(async () => jest.advanceTimersByTime(50));
  return view;
};

type PanEvent = { translationX?: number; translationY?: number; velocityX?: number; velocityY?: number };
/**
 * A one-finger drag through the given points, released with the last one's
 * velocity. As on a phone, the distance counts from where the drag was
 * recognised, so there it is zero and only the finger's place tells its way.
 */
const drag = async (...points: PanEvent[]) => {
  const last = points[points.length - 1];
  await act(async () => {
    fireGestureHandler(getByGestureTestId("photo-viewer-pan"), [
      { state: State.BEGAN, translationX: 0, translationY: 0, absoluteX: 200, absoluteY: 400 },
      {
        state: State.ACTIVE,
        translationX: 0,
        translationY: 0,
        absoluteX: 200 + Math.sign(points[0].translationX ?? 0) * 10,
        absoluteY: 400 + Math.sign(points[0].translationY ?? 0) * 10,
      },
      ...points.map((point) => ({ translationX: 0, translationY: 0, ...point })),
      { state: State.END, translationX: 0, translationY: 0, velocityX: 0, velocityY: 0, ...last },
    ]);
    jest.advanceTimersByTime(1000);
  });
};

afterEach(() => {
  jest.useRealTimers();
});

test("only a window of frames is mounted: originals one either side, thumbnails two either side", async () => {
  const input = props();
  input.frames = roll(1000);
  input.frame = input.frames[500];
  await render(<PhotoViewer {...input} />);
  const mounted = (id: string) => screen.queryByTestId(`photo-page-${id}`, { includeHiddenElements: true });
  expect(mounted("photo-498")).not.toBeOnTheScreen();
  expect(mounted("photo-504")).not.toBeOnTheScreen();
  for (const page of [499, 500, 501, 502, 503]) expect(mounted(`photo-${page}`)).toBeOnTheScreen();
  expect(
    screen.getAllByTestId(/^photo-original-/, { includeHiddenElements: true }).map((node) => node.props.testID),
  ).toEqual(["photo-original-photo-500", "photo-original-photo-502"]);
  expect(screen.getByTestId("photo-viewer-photo").props.source[0]).toEqual({
    uri: "https://cdn.example.com/photo-501.jpg",
    cacheKey: "photo:photo-501:original",
  });
  expect(screen.getByTestId("photo-viewer-thumbnail").props.source[0].cacheKey).toBe("photo:photo-501:thumbnail");
  expect(screen.getByTestId("photo-preview-photo-499", { includeHiddenElements: true }).props.source[0].cacheKey).toBe(
    "photo:photo-499:thumbnail",
  );
});

test("a swipe selects the next frame as it passes halfway, before the finger lifts", async () => {
  const input = props();
  input.frames = roll(3);
  input.frame = input.frames[1];
  await renderPager(input);
  await drag({ translationX: -stride * 0.3 }, { translationX: -stride * 0.6 }, { translationX: -stride * 0.3 });
  // Past halfway it moved on; dragging back and releasing slowly returned to the frame it left.
  expect(input.onMove).toHaveBeenCalledTimes(1);
  expect(input.onMove).toHaveBeenCalledWith("photo-3");
});

test("a flick moves on after a short drag; a slow short drag springs back", async () => {
  const input = props();
  input.frames = roll(3);
  input.frame = input.frames[1];
  await renderPager(input);
  await drag({ translationX: -stride * 0.3, velocityX: -100 });
  expect(input.onMove).not.toHaveBeenCalled();
  await drag({ translationX: stride * 0.1, velocityX: 1200 });
  expect(input.onMove).toHaveBeenCalledTimes(1);
  expect(input.onMove).toHaveBeenCalledWith("photo-1");
});

test("the first and last frames rubber-band instead of moving on", async () => {
  const input = props();
  input.frames = roll(2);
  const view = await renderPager(input);
  await drag({ translationX: stride * 0.8, velocityX: 2000 });
  expect(input.onMove).not.toHaveBeenCalled();
  await view.rerender(<PhotoViewer {...input} frame={input.frames[1]} />);
  await drag({ translationX: -stride * 0.8, velocityX: -2000 });
  expect(input.onMove).not.toHaveBeenCalled();
});

test("a preloaded neighbour is already sharp when it becomes current", async () => {
  const input = props();
  input.frames = roll(3);
  input.frame = input.frames[0];
  const view = await render(<PhotoViewer {...input} />);
  await fireEvent(screen.getByTestId("photo-original-photo-2", { includeHiddenElements: true }), "display");
  await view.rerender(<PhotoViewer {...input} frame={input.frames[1]} />);
  expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:photo-2:original");
  expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
  // The neighbour that is now one away starts loading its original too.
  expect(screen.getByTestId("photo-original-photo-3", { includeHiddenElements: true })).toBeOnTheScreen();
});

test("zooming disables paging until the frame is back at rest", async () => {
  const input = props();
  input.frames = roll(3);
  input.frame = input.frames[1];
  await renderPager(input);
  const doubleTap = async () =>
    act(async () => {
      fireGestureHandler(getByGestureTestId("photo-viewer-double-tap"), [
        { state: State.BEGAN, x: 100, y: 100 },
        { state: State.ACTIVE, x: 100, y: 100 },
        { state: State.END, x: 100, y: 100 },
      ]);
      jest.advanceTimersByTime(1000);
    });
  await doubleTap();
  await drag({ translationX: -stride * 0.8, velocityX: -2000 });
  expect(input.onMove).not.toHaveBeenCalled();
  await doubleTap();
  await drag({ translationX: -stride * 0.8, velocityX: -2000 });
  expect(input.onMove).toHaveBeenCalledWith("photo-3");
});

test("a pinch zooms the current frame and disables paging", async () => {
  const input = props();
  input.frames = roll(3);
  input.frame = input.frames[1];
  await renderPager(input);
  await act(async () => {
    fireGestureHandler(getByGestureTestId("photo-viewer-pinch"), [
      { state: State.BEGAN, scale: 1, focalX: 100, focalY: 100 },
      { state: State.ACTIVE, scale: 1, focalX: 100, focalY: 100 },
      { scale: 2, focalX: 100, focalY: 100 },
      { state: State.END, scale: 2, focalX: 100, focalY: 100 },
    ]);
    jest.advanceTimersByTime(1000);
  });
  await drag({ translationX: -stride * 0.8, velocityX: -2000 });
  expect(input.onMove).not.toHaveBeenCalled();
});

test("a zoomed photo stops at its own edges, not at the screen's", async () => {
  await renderPager(props());
  const { width } = Dimensions.get("window");
  const height = 600;
  await fireEvent(screen.getByTestId("photo-viewer-pager"), "layout", { nativeEvent: { layout: { width, height } } });
  // Twice as wide as it is tall.
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "load", {
    nativeEvent: { source: { width: 4000, height: 2000 } },
  });
  const moved = () => {
    const { transform } = getAnimatedStyle(screen.getByTestId("photo-page-photo-1"));
    return Object.assign({}, ...(transform as object[])) as { translateX: number; translateY: number; scale: number };
  };
  const scale = 2.5;
  const limitY = Math.max(0, ((width / 2) * scale - height) / 2);
  await act(async () => {
    fireGestureHandler(getByGestureTestId("photo-viewer-double-tap"), [
      { state: State.BEGAN, x: width / 2, y: 20 },
      { state: State.ACTIVE, x: width / 2, y: 20 },
      { state: State.END, x: width / 2, y: 20 },
    ]);
    jest.advanceTimersByTime(1000);
  });
  expect(moved()).toEqual({ translateX: 0, translateY: expect.closeTo(limitY, 1), scale });

  await drag({ translationX: 5000, translationY: -5000 });
  expect(moved()).toEqual({
    translateX: expect.closeTo((width * scale - width) / 2, 1),
    translateY: expect.closeTo(-limitY, 1),
    scale,
  });
});

test("dragging the photo down closes the viewer; a short drag springs back", async () => {
  const input = props();
  await renderPager(input);
  await drag({ translationY: 60, velocityY: 100 });
  expect(screen.getByTestId("photo-viewer-dialog").props.visible).toBe(true);
  await drag({ translationY: 220, velocityY: 300 });
  expect(screen.getByTestId("photo-viewer-dialog", { includeHiddenElements: true }).props.visible).toBe(false);
});

test("tapping a strip frame moves the viewer there", async () => {
  const input = props();
  input.frames = roll(6);
  const view = await renderPager(input);
  await userEvent
    .setup({ advanceTimers: jest.advanceTimersByTime })
    .press(screen.getByRole("imagebutton", { name: "Photo 5, by You" }));
  expect(input.onMove).toHaveBeenCalledWith("photo-5");
  await view.rerender(<PhotoViewer {...input} frame={input.frames[4]} />);
  await act(async () => jest.advanceTimersByTime(1000));
  expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:photo-5:original");
  expect(screen.queryByTestId("photo-page-photo-1", { includeHiddenElements: true })).not.toBeOnTheScreen();
});

test("reaching the loaded end asks for more frames once", async () => {
  const input = props();
  input.frames = roll(10);
  input.frame = input.frames[2];
  const view = await render(<PhotoViewer {...input} hasMore />);
  expect(input.onLoadMore).not.toHaveBeenCalled();
  await view.rerender(<PhotoViewer {...input} hasMore frame={input.frames[7]} notice="Saved" />);
  expect(input.onLoadMore).toHaveBeenCalledTimes(1);
  await view.rerender(<PhotoViewer {...input} hasMore frame={input.frames[7]} notice={null} />);
  expect(input.onLoadMore).toHaveBeenCalledTimes(1);
});

test("save progress and results sit over the photo and keep it on screen", async () => {
  const input = props();
  const view = await render(<PhotoViewer {...input} />);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  await view.rerender(<PhotoViewer {...input} busy progressLabel="Saving 1 of 1" />);
  expect(screen.getByTestId("photo-viewer-status")).toHaveStyle({ position: "absolute", bottom: 0 });
  expect(within(screen.getByTestId("photo-viewer-status")).getByText("Saving 1 of 1")).toBeOnTheScreen();
  await view.rerender(<PhotoViewer {...input} notice="Saved to Photos." />);
  expect(within(screen.getByTestId("photo-viewer-status")).getByText("Saved to Photos.")).toBeOnTheScreen();
  await view.rerender(<PhotoViewer {...input} unsavedCount={1} />);
  expect(
    within(screen.getByTestId("photo-viewer-status")).getByRole("button", { name: "Retry 1 unsaved" }),
  ).toBeOnTheScreen();
  expect(screen.getByTestId("photo-viewer-photo")).toBeOnTheScreen();
  expect(screen.getByTestId("photo-viewer-thumbnail")).toBeOnTheScreen();
  expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
});

test("a stalled original exposes retry after 30 seconds and resets when reopened", async () => {
  jest.useFakeTimers();
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const input = props();
  const view = await render(<PhotoViewer {...input} />);
  try {
    expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(30_000));
    expect(screen.getByText("Couldn’t load this photo.")).toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Try again" })).toBeOnTheScreen();
    expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
    expect(warn).toHaveBeenCalledWith("photo.viewer.load_failed", { photoId: "photo-1", reason: "timeout" });
    await view.rerender(<PhotoViewer {...input} frame={null} />);
    await view.rerender(<PhotoViewer {...input} />);
    expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
  } finally {
    await view.unmount();
    warn.mockRestore();
    jest.useRealTimers();
  }
});

test("displaying an original cancels the loading timeout", async () => {
  jest.useFakeTimers();
  const view = await render(<PhotoViewer {...props()} />);
  try {
    await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
    await act(async () => jest.advanceTimersByTime(30_000));
    expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
    expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-photo")).toBeOnTheScreen();
  } finally {
    await view.unmount();
    jest.useRealTimers();
  }
});

test("a slow original keeps loading while bytes arrive, and gives up only once they stop", async () => {
  jest.useFakeTimers();
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const view = await render(<PhotoViewer {...props()} />);
  try {
    // Two minutes of a slow download, a chunk every 20 seconds.
    for (let loaded = 1; loaded <= 6; loaded += 1) {
      await act(async () => jest.advanceTimersByTime(20_000));
      await fireEvent(screen.getByTestId("photo-viewer-photo"), "progress", {
        nativeEvent: { loaded: loaded * 1024, total: 10 * 1024 },
      });
    }
    expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
    expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();

    await act(async () => jest.advanceTimersByTime(29_000));
    expect(screen.getByTestId("photo-viewer-photo")).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(screen.getByText("Couldn’t load this photo.")).toBeOnTheScreen();
    expect(warn).toHaveBeenCalledWith("photo.viewer.load_failed", { photoId: "photo-1", reason: "timeout" });
  } finally {
    await view.unmount();
    warn.mockRestore();
    jest.useRealTimers();
  }
});

test("Try again renews the link and starts a new stall timer", async () => {
  jest.useFakeTimers();
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const input = props();
  const view = await render(<PhotoViewer {...input} />);
  try {
    await act(async () => jest.advanceTimersByTime(30_000));
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(input.onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(29_000));
    expect(screen.getByTestId("photo-viewer-photo")).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(screen.getByText("Couldn’t load this photo.")).toBeOnTheScreen();
  } finally {
    await view.unmount();
    warn.mockRestore();
    jest.useRealTimers();
  }
});

test("a renewal shows the thumbnail and doesn't count toward the stall timer", async () => {
  jest.useFakeTimers();
  const input = props();
  let completeRenewal!: () => void;
  input.onRetry = jest.fn(() => new Promise<void>((resolve) => (completeRenewal = resolve)));
  const view = await render(<PhotoViewer {...input} />);
  try {
    await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "HTTP 403" } });
    expect(screen.queryByTestId("photo-viewer-photo")).not.toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-thumbnail").props.source[0].cacheKey).toBe("photo:photo-1:thumbnail");
    await act(async () => jest.advanceTimersByTime(60_000));
    expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();
    await act(async () => completeRenewal());
    expect(screen.getByTestId("photo-viewer-photo")).toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-thumbnail")).toBeOnTheScreen();
  } finally {
    await view.unmount();
    jest.useRealTimers();
  }
});

test("a renewal loads the links it resolves with, before the contact sheet catches up", async () => {
  const input = props();
  input.onRetry = jest.fn().mockResolvedValue({
    url: "https://cdn.example.com/renewed.jpg",
    thumbnailUrl: "https://cdn.example.com/renewed-thumb.webp",
  });
  await render(<PhotoViewer {...input} />);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "HTTP 403" } });
  await act(async () => {});
  expect(input.onRetry).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("photo-viewer-photo").props.source[0]).toEqual({
    uri: "https://cdn.example.com/renewed.jpg",
    cacheKey: "photo:photo-1:original",
  });
});

test("a neighbour that fails waits, then renews its link once it is current", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const input = props();
  input.frames = roll(3);
  input.frame = input.frames[0];
  const view = await render(<PhotoViewer {...input} />);
  try {
    await fireEvent(screen.getByTestId("photo-original-photo-2", { includeHiddenElements: true }), "error", {
      nativeEvent: { error: "HTTP 403" },
    });
    // Renewal follows the open frame, so a neighbour's failure can't use it yet.
    expect(input.onRetry).not.toHaveBeenCalled();
    expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();
    await view.rerender(<PhotoViewer {...input} frame={input.frames[1]} />);
    expect(input.onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
    await act(async () => {});
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].cacheKey).toBe("photo:photo-2:original");
    // That was this visit's renewal; another error offers Try again.
    await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "HTTP 403" } });
    expect(input.onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Couldn’t load this photo.")).toBeOnTheScreen();
  } finally {
    warn.mockRestore();
  }
});

describe("a photo that isn't on the phone, with no network", () => {
  const goOnline = (online: boolean) => act(async () => onlineManager.setOnline(online));
  const failPhoto = () =>
    fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "network" } });
  /** Opens a photo offline; its renewal fails like every other request. */
  const openOffline = async (input: ComponentProps<typeof PhotoViewer>) => {
    input.onRetry = jest.fn().mockRejectedValue(new Error("Network Error"));
    onlineManager.setOnline(false);
    const view = await render(<PhotoViewer {...input} />);
    await failPhoto();
    await screen.findByText("No connection");
    return view;
  };

  beforeEach(() => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(async () => {
    await goOnline(true);
    jest.mocked(console.warn).mockRestore();
  });

  test("keeps its small picture in view, with a line above it that says why", async () => {
    await openOffline(props());

    expect(screen.getByTestId("photo-viewer-thumbnail")).toBeOnTheScreen();
    const line = screen.getByTestId("photo-viewer-failed");
    expect(within(line).getByRole("alert")).toHaveTextContent("No connection");
    expect(within(line).getByRole("button", { name: "Try again" })).toBeEnabled();
    // It takes its own height at the top, not the whole photo.
    expect(line.props.className).toContain("top-0");
    expect(line.props.className).not.toMatch(/\binset-0\b|bottom-0/);
  });

  test("stays where it is while the small picture under it is zoomed", async () => {
    await openOffline(props());
    await pinchTo(3);

    const page = screen.getByTestId("photo-page-photo-1");
    expect(getAnimatedStyle(page).transform).toContainEqual({ scale: 3 });
    expect(within(page).getByTestId("photo-viewer-thumbnail")).toBeOnTheScreen();
    expect(within(page).queryByTestId("photo-viewer-failed")).not.toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-failed")).toBeOnTheScreen();
  });

  test("loads by itself when the network is back", async () => {
    const input = props();
    await openOffline(input);
    jest.mocked(input.onRetry).mockClear().mockResolvedValue({
      url: "https://cdn.example.com/renewed.jpg",
      thumbnailUrl: "https://cdn.example.com/renewed-thumb.webp",
      displayUrl: "",
    });

    await goOnline(true);

    expect(input.onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("photo-viewer-failed")).not.toBeOnTheScreen();
    expect(screen.getByTestId("photo-viewer-photo").props.source[0].uri).toBe("https://cdn.example.com/renewed.jpg");
  });

  test("tries once each time the network is back, never again and again", async () => {
    const input = props();
    await openOffline(input);
    jest.mocked(input.onRetry).mockClear();

    await goOnline(true);
    expect(await screen.findByText("Couldn’t load this photo.")).toBeOnTheScreen();
    expect(input.onRetry).toHaveBeenCalledTimes(1);

    await goOnline(false);
    await goOnline(true);
    expect(input.onRetry).toHaveBeenCalledTimes(2);
  });

  test("waits for its turn when another photo is open as the network returns", async () => {
    const input = props();
    input.frames = roll(3);
    input.frame = input.frames[0];
    const view = await openOffline(input);
    jest.mocked(input.onRetry).mockClear().mockResolvedValue(undefined);
    await view.rerender(<PhotoViewer {...input} frame={input.frames[1]} />);
    await goOnline(true);
    expect(input.onRetry).not.toHaveBeenCalled();

    await view.rerender(<PhotoViewer {...input} frame={input.frames[0]} />);
    expect(input.onRetry).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(screen.queryByTestId("photo-viewer-failed")).not.toBeOnTheScreen();
  });
});

test("a neighbour still loading has no deadline until it is current", async () => {
  jest.useFakeTimers();
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const input = props();
  input.frames = roll(3);
  input.frame = input.frames[0];
  const view = await render(<PhotoViewer {...input} />);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  await act(async () => jest.advanceTimersByTime(60_000));
  await view.rerender(<PhotoViewer {...input} frame={input.frames[1]} />);
  expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
  expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();
  await act(async () => jest.advanceTimersByTime(30_000));
  expect(screen.getByText("Couldn’t load this photo.")).toBeOnTheScreen();
  expect(warn).toHaveBeenCalledWith("photo.viewer.load_failed", { photoId: "photo-2", reason: "timeout" });
  await view.unmount();
  warn.mockRestore();
});

/** A roll whose photos have a screen-sized copy. Ids are the test's own: a copy found missing stays so for the session. */
const rollWithCopies = (name: string, count: number) =>
  roll(count).map((item, page) => {
    const id = `${name}-${page + 1}`;
    return {
      ...item,
      photo: buildPhoto({
        id,
        url: `https://cdn.example.com/${id}.jpg`,
        thumbnailUrl: `https://cdn.example.com/${id}-thumb.webp`,
        displayUrl: `https://cdn.example.com/${id}-display.jpg`,
      }),
    };
  });
const copyOf = (id: string) => ({ uri: `https://cdn.example.com/${id}-display.jpg`, cacheKey: `photo:${id}:display` });
const originalOf = (id: string) => ({ uri: `https://cdn.example.com/${id}.jpg`, cacheKey: `photo:${id}:original` });
const shownSource = () => screen.getByTestId("photo-viewer-photo").props.source[0];
// What Android says of a file that isn't there, and what an iPhone says of a bad network.
// A new one each time: the event keeps the object it is given.
const imageError = () => ({
  nativeEvent: {
    error:
      "Failed to load resource\nThere was 1 root cause:\ncom.bumptech.glide.load.HttpException(Forbidden, status code: 403)",
  },
});
const networkError = () => ({ nativeEvent: { error: "The request timed out." } });

const pinchTo = (scale: number) =>
  act(async () => {
    fireGestureHandler(getByGestureTestId("photo-viewer-pinch"), [
      { state: State.BEGAN, scale: 1, focalX: 100, focalY: 100 },
      { state: State.ACTIVE, scale: 1, focalX: 100, focalY: 100 },
      { scale, focalX: 100, focalY: 100 },
      { state: State.END, scale, focalX: 100, focalY: 100 },
    ]);
    jest.advanceTimersByTime(1000);
  });

test("the open photo and its neighbours load their screen-sized copies, and no original", async () => {
  const input = props();
  input.frames = rollWithCopies("copies", 5);
  input.frame = input.frames[2];
  await render(<PhotoViewer {...input} />);
  expect(shownSource()).toEqual(copyOf("copies-3"));
  for (const id of ["copies-2", "copies-4"]) {
    expect(screen.getByTestId(`photo-original-${id}`, { includeHiddenElements: true }).props.source[0]).toEqual(
      copyOf(id),
    );
  }
});

test("a missing copy gives way to the original at once, and isn't asked for again", async () => {
  jest.useFakeTimers();
  const input = props();
  input.frames = rollWithCopies("missing", 1);
  input.frame = input.frames[0];
  const view = await render(<PhotoViewer {...input} />);
  await act(async () => jest.advanceTimersByTime(20_000));
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", imageError());
  expect(shownSource()).toEqual(originalOf("missing-1"));
  expect(input.onRetry).not.toHaveBeenCalled();
  // The original has its own time to arrive.
  await act(async () => jest.advanceTimersByTime(20_000));
  expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();

  await view.unmount();
  await render(<PhotoViewer {...input} />);
  expect(shownSource()).toEqual(originalOf("missing-1"));
});

test("a new photo's missing copy is asked for again on the next visit, since it may still be on its way", async () => {
  const input = props();
  input.frames = rollWithCopies("young", 1).map((item) => ({
    ...item,
    photo: { ...item.photo, createdAt: new Date(Date.now() - 30_000).toISOString() },
  }));
  input.frame = input.frames[0];
  const view = await render(<PhotoViewer {...input} />);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", imageError());
  expect(shownSource()).toEqual(originalOf("young-1"));
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");

  await view.unmount();
  await render(<PhotoViewer {...input} />);
  expect(shownSource()).toEqual(copyOf("young-1"));
});

test("on a bad network the copy is asked for again, then Try again shows, and no original is loaded", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const input = props();
  input.frames = rollWithCopies("bad-network", 1);
  input.frame = input.frames[0];
  await render(<PhotoViewer {...input} />);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", networkError());
  await act(async () => {});
  expect(input.onRetry).toHaveBeenCalledTimes(1);
  expect(shownSource()).toEqual(copyOf("bad-network-1"));
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", networkError());
  expect(screen.getByText("Couldn’t load this photo.")).toBeOnTheScreen();
  await userEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(shownSource()).toEqual(copyOf("bad-network-1"));
  warn.mockRestore();
});

test.each([
  ["the network", networkError, copyOf],
  ["a missing copy", imageError, originalOf],
])("a neighbour that fails because of %s loads no original until it is opened", async (reason, error, opened) => {
  const name = `next-${reason.replaceAll(" ", "-")}`;
  const input = props();
  input.frames = rollWithCopies(name, 2);
  input.frame = input.frames[0];
  const view = await render(<PhotoViewer {...input} />);
  const neighbour = () => screen.getByTestId(`photo-original-${name}-2`, { includeHiddenElements: true });
  await fireEvent(neighbour(), "error", error());
  expect(neighbour().props.source[0]).toEqual(copyOf(`${name}-2`));
  await view.rerender(<PhotoViewer {...input} frame={input.frames[1]} />);
  await act(async () => {});
  expect(shownSource()).toEqual(opened(`${name}-2`));
});

test("a thumbnail that was given up on doesn't bring the original: a bad network does that too", async () => {
  giveUpOnImage("photo:no-thumbnail-1:thumbnail");
  const input = props();
  input.frames = rollWithCopies("no-thumbnail", 1);
  input.frame = input.frames[0];
  await render(<PhotoViewer {...input} />);
  expect(shownSource()).toEqual(copyOf("no-thumbnail-1"));
});

test("a photo that never gets copies opens its original, with no thumbnail asked for under it", async () => {
  const input = props();
  const photo = buildPhoto({ id: "heic-1", contentType: "image/heic", displayUrl: null });
  input.frame = { ...input.frame!, photo };
  input.frames = [input.frame];
  await render(<PhotoViewer {...input} />);
  expect(shownSource()).toEqual({ uri: photo.url, cacheKey: "photo:heic-1:original" });
  expect(screen.queryByTestId("photo-viewer-thumbnail")).not.toBeOnTheScreen();
});

test("expired links are renewed once, and the photo starts over from its copy", async () => {
  const input = props();
  input.frames = rollWithCopies("expired", 1);
  input.frame = input.frames[0];
  input.onRetry = jest.fn().mockResolvedValue({
    url: "https://cdn.example.com/renewed.jpg",
    thumbnailUrl: "https://cdn.example.com/renewed-thumb.webp",
    displayUrl: "https://cdn.example.com/renewed-display.jpg",
  });
  await render(<PhotoViewer {...input} />);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", imageError());
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", imageError());
  await act(async () => {});
  expect(input.onRetry).toHaveBeenCalledTimes(1);
  expect(shownSource()).toEqual({
    uri: "https://cdn.example.com/renewed-display.jpg",
    cacheKey: "photo:expired-1:display",
  });
});

test("zooming in lays the original over the copy, without moving or reloading what is there", async () => {
  const input = props();
  input.frames = rollWithCopies("zoomed", 2);
  input.frame = input.frames[0];
  const view = await renderPager(input);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  expect(screen.queryByTestId("photo-viewer-zoomed")).not.toBeOnTheScreen();

  await pinchTo(2);
  const copy = screen.getByTestId("photo-viewer-photo");
  const place = getAnimatedStyle(screen.getByTestId("photo-page-zoomed-1"));
  expect(place.transform).toContainEqual({ scale: 2 });
  const original = screen.getByTestId("photo-viewer-zoomed");
  expect(original.props.source[0]).toEqual(originalOf("zoomed-1"));
  expect(copy.props.source[0]).toEqual(copyOf("zoomed-1"));
  expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();

  // It arrives, and the roll signs new links meanwhile: same place, same pictures.
  await fireEvent(original, "display");
  const resigned = { ...input.frame, photo: { ...input.frame.photo, url: "https://cdn.example.com/resigned.jpg" } };
  await view.rerender(<PhotoViewer {...input} frame={resigned} />);
  expect(getAnimatedStyle(screen.getByTestId("photo-page-zoomed-1"))).toEqual(place);
  expect(screen.getByTestId("photo-viewer-photo")).toBe(copy);
  expect(screen.getByTestId("photo-viewer-zoomed").props.source[0]).toEqual(originalOf("zoomed-1"));

  // The next photo starts with its copy alone.
  await view.rerender(<PhotoViewer {...input} frame={input.frames[1]} />);
  await act(async () => jest.advanceTimersByTime(1000));
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  expect(shownSource()).toEqual(copyOf("zoomed-2"));
  expect(screen.queryByTestId("photo-viewer-zoomed", { includeHiddenElements: true })).not.toBeOnTheScreen();
});

test("a photo zoomed before its copy arrives waits for it, then loads its original", async () => {
  const input = props();
  input.frames = rollWithCopies("early", 1);
  input.frame = input.frames[0];
  await renderPager(input);
  await pinchTo(2);
  expect(screen.queryByTestId("photo-viewer-zoomed")).not.toBeOnTheScreen();
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  expect(screen.getByTestId("photo-viewer-zoomed").props.source[0]).toEqual(originalOf("early-1"));
});

test("a zoomed original is drawn larger than the screen, in exactly the copy's place", async () => {
  const input = props();
  input.frames = rollWithCopies("drawn", 1);
  input.frame = input.frames[0];
  await renderPager(input);
  await fireEvent(screen.getByTestId("photo-viewer-pager"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 393, height: 610 } },
  });
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  await pinchTo(2);
  const size = zoomedSize(Dimensions.get("window").width, 610, PixelRatio.get());
  expect(size).toBeGreaterThan(1);
  // Both edges stick out by the same amount, and the scale brings them back.
  // Never `scale`, which scales depth too: iOS then draws the photo blurry.
  expect(screen.getByTestId("photo-viewer-zoomed").parent).toHaveStyle({
    width: `${size * 100}%`,
    height: `${size * 100}%`,
    left: `${(1 - size) * 50}%`,
    top: `${(1 - size) * 50}%`,
    transform: [{ scaleX: 1 / size }, { scaleY: 1 / size }],
  });
});

test("on Wi-Fi too, a photo's original waits for a zoom, however long someone looks at it", async () => {
  const input = props();
  input.frames = rollWithCopies("looked", 2);
  input.frame = input.frames[0];
  await renderPager(input);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  await act(async () => jest.advanceTimersByTime(60_000));
  // Not on screen, nor out of sight.
  expect(JSON.stringify(screen.toJSON())).not.toContain(`"source":[{"uri":"${originalOf("looked-1").uri}"`);

  await pinchTo(2);
  expect(screen.getByTestId("photo-viewer-zoomed").props.source[0]).toEqual(originalOf("looked-1"));
});

test("a copy keeps all its pixels for the zoom, and an original is sized to the screen", async () => {
  const input = props();
  input.frames = rollWithCopies("pixels", 1);
  input.frame = input.frames[0];
  await renderPager(input);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  expect(screen.getByTestId("photo-viewer-photo").props.allowDownscaling).toBe(false);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", imageError());
  expect(shownSource()).toEqual(originalOf("pixels-1"));
  expect(screen.getByTestId("photo-viewer-photo").props.allowDownscaling).toBe(true);
});

test("a twitch of two fingers loads no original", async () => {
  const input = props();
  input.frames = rollWithCopies("twitch", 1);
  input.frame = input.frames[0];
  await renderPager(input);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  await pinchTo(1.1);
  expect(screen.queryByTestId("photo-viewer-zoomed")).not.toBeOnTheScreen();
});

test("an original that can't be had renews its link once, then leaves the copy as it is", async () => {
  const input = props();
  input.frames = rollWithCopies("refused", 1);
  input.frame = input.frames[0];
  input.onRetry = jest.fn().mockResolvedValue({
    url: "https://cdn.example.com/renewed.jpg",
    thumbnailUrl: "https://cdn.example.com/renewed-thumb.webp",
    displayUrl: "https://cdn.example.com/renewed-display.jpg",
  });
  await renderPager(input);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  await pinchTo(2);
  await fireEvent(screen.getByTestId("photo-viewer-zoomed"), "error", imageError());
  await act(async () => {});
  expect(screen.getByTestId("photo-viewer-zoomed").props.source[0]).toEqual({
    uri: "https://cdn.example.com/renewed.jpg",
    cacheKey: "photo:refused-1:original",
  });
  await fireEvent(screen.getByTestId("photo-viewer-zoomed"), "error", imageError());
  await act(async () => {});
  expect(input.onRetry).toHaveBeenCalledTimes(1);
  expect(shownSource()).toEqual(copyOf("refused-1"));
  expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
  expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();
});

test("an original that couldn't be had offline is tried once more each time someone zooms in again", async () => {
  const input = props();
  input.frames = rollWithCopies("offline", 1);
  input.frame = input.frames[0];
  input.onRetry = jest.fn().mockRejectedValue(new Error("Network Error"));
  await renderPager(input);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  const zoomed = () => screen.getByTestId("photo-viewer-zoomed");
  const fail = async () => {
    await fireEvent(zoomed(), "error", imageError());
    await act(async () => {});
  };

  await pinchTo(2);
  const first = zoomed();
  await fail();
  // Nothing tries by itself, nor while the photo stays zoomed.
  await act(async () => jest.advanceTimersByTime(60_000));
  await pinchTo(1.5);
  expect(zoomed()).toBe(first);
  expect(input.onRetry).toHaveBeenCalledTimes(1);

  await pinchTo(0.1);
  expect(zoomed()).toBe(first);
  await pinchTo(2);
  const second = zoomed();
  expect(second).not.toBe(first);
  expect(second.props.source[0]).toEqual(originalOf("offline-1"));
  await fail();
  expect(zoomed()).toBe(second);
  expect(input.onRetry).toHaveBeenCalledTimes(2);
});

test("an original that is there stays when someone zooms out and in again", async () => {
  const input = props();
  input.frames = rollWithCopies("kept", 1);
  input.frame = input.frames[0];
  await renderPager(input);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  await pinchTo(2);
  const original = screen.getByTestId("photo-viewer-zoomed");
  await fireEvent(original, "display");
  await pinchTo(0.1);
  await pinchTo(2);
  expect(screen.getByTestId("photo-viewer-zoomed")).toBe(original);
});

test("the time reads on a 24-hour clock that starts at 00", async () => {
  const input = props();
  const midnight = new Date(2026, 9, 31, 0, 5).toISOString();
  input.frame = { ...input.frame!, photo: buildPhoto({ createdAt: midnight }) };
  await render(<PhotoViewer {...input} />);
  expect(screen.getByRole("adjustable").props.accessibilityLabel).toMatch(/00:05$/);
});

test("a save under way can be stopped, and what didn't save can be retried or let go", async () => {
  const input = props();
  const onStop = jest.fn();
  const view = await render(<PhotoViewer {...input} busy progressLabel="Saving 1 of 3" onStop={onStop} />);
  const user = userEvent.setup();
  expect(screen.getByText("Saving 1 of 3")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Stop saving or sharing" }));
  expect(onStop).toHaveBeenCalledTimes(1);

  await view.rerender(<PhotoViewer {...input} unsavedCount={2} />);
  await user.press(screen.getByRole("button", { name: "Retry 2 unsaved" }));
  expect(input.onRetrySave).toHaveBeenCalledTimes(1);
  await user.press(screen.getByRole("button", { name: "Dismiss unsaved photos" }));
  expect(input.onDismissUnsaved).toHaveBeenCalledTimes(1);
});

test("automatic renewal keeps loading visible and cannot replace a different photo opened while it waits", async () => {
  const input = props();
  const second = {
    ...input.frame!,
    photo: buildPhoto({ id: "photo-2", url: "https://cdn.example.com/second", displayUrl: "" }),
  };
  input.frames = [input.frame!, second];
  let completeRenewal!: () => void;
  input.onRetry = jest.fn(() => new Promise<void>((resolve) => (completeRenewal = resolve)));
  const view = await render(<PhotoViewer {...input} />);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "error", { nativeEvent: { error: "HTTP 403" } });
  expect(input.onRetry).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("Loading photo")).toBeOnTheScreen();
  expect(screen.queryByText("Couldn’t load this photo.")).not.toBeOnTheScreen();
  expect(screen.queryByTestId("photo-viewer-photo")).not.toBeOnTheScreen();

  await view.rerender(<PhotoViewer {...input} frames={[input.frame!, second]} frame={second} />);
  await fireEvent(screen.getByTestId("photo-viewer-photo"), "display");
  await act(async () => completeRenewal());
  expect(screen.getByTestId("photo-viewer-photo").props.source[0].uri).toBe(second.photo.url);
  expect(screen.queryByLabelText("Loading photo")).not.toBeOnTheScreen();
});

test("the compact attribution retains accessible next/previous navigation", async () => {
  const input = props();
  const second = { ...input.frame!, photo: buildPhoto({ id: "photo-2" }), number: 2 };
  input.frames = [input.frame!, second];
  const view = await render(<PhotoViewer {...input} />);
  try {
    await fireEvent(screen.getByRole("adjustable"), "accessibilityAction", {
      nativeEvent: { actionName: "increment" },
    });
    expect(input.onMove).toHaveBeenCalledWith("photo-2");
    input.onMove = jest.fn();
    await view.rerender(<PhotoViewer {...input} frames={[input.frame!, second]} frame={second} />);
    await fireEvent(screen.getByRole("adjustable"), "accessibilityAction", {
      nativeEvent: { actionName: "decrement" },
    });
    expect(input.onMove).toHaveBeenCalledWith("photo-1");
    expect(screen.queryByRole("button", { name: "Next photo" })).not.toBeOnTheScreen();
    expect(screen.getByRole("button", { name: "Save to Photos" })).toHaveTextContent("Save");
  } finally {
    await view.unmount();
  }
});

test("iOS close preserves the photo and attribution until the native fade finishes", async () => {
  const input = props();
  input.frame = { ...input.frame!, by: "Leila" };
  const view = await render(<PhotoViewer {...input} />);
  await userEvent.setup().press(screen.getByRole("button", { name: "Close photo" }));
  const closing = screen.getByTestId("photo-viewer-dialog", { includeHiddenElements: true });
  expect(closing.props.visible).toBe(false);
  expect(input.onClose).not.toHaveBeenCalled();
  expect(screen.getByTestId("photo-viewer-photo", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.getByRole("adjustable", { includeHiddenElements: true }).props.accessibilityLabel).toContain("Leila");
  expect(screen.queryByText("Unknown photographer", { includeHiddenElements: true })).not.toBeOnTheScreen();
  await act(async () => closing.props.onDismiss());
  expect(input.onClose).toHaveBeenCalledTimes(1);
  await view.rerender(<PhotoViewer {...input} frame={null} />);
  expect(screen.queryByTestId("photo-viewer-dialog", { includeHiddenElements: true })).not.toBeOnTheScreen();
  await view.rerender(<PhotoViewer {...input} />);
  expect(screen.getByRole("adjustable").props.accessibilityLabel).toContain("Leila");
});

test("Android close does not wait for the iOS-only dismissal event", async () => {
  const platform = jest.replaceProperty(Platform, "OS", "android");
  try {
    const input = props();
    await render(<PhotoViewer {...input} />);
    await userEvent.setup().press(screen.getByRole("button", { name: "Close photo" }));
    expect(input.onClose).toHaveBeenCalledTimes(1);
  } finally {
    platform.restore();
  }
});

test("changing photos clears a closing menu's deferred action", async () => {
  const input = props();
  input.isOwn = false;
  input.frame = { ...input.frame!, by: "Grace" };
  input.frames = [input.frame];
  input.canDelete = true;
  input.onReport = jest.fn();
  const view = await render(<PhotoViewer {...input} />);
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "More" }));
  await user.press(
    within(screen.getByTestId("photo-menu-dialog")).getByRole("button", { name: "Delete Grace’s photo" }),
  );
  const second = { ...input.frame!, photo: buildPhoto({ id: "photo-2" }), by: "Leila" };
  await view.rerender(
    <PhotoViewer
      {...input}
      frames={[input.frame!, second]}
      frame={second}
      isOwn={false}
      canDelete
      onReport={jest.fn()}
    />,
  );
  await act(async () => screen.getByTestId("photo-menu-dialog", { includeHiddenElements: true }).props.onDismiss());
  expect(input.onDelete).not.toHaveBeenCalled();
  await user.press(screen.getByRole("button", { name: "More" }));
  expect(screen.getByRole("button", { name: "Delete Leila’s photo" })).toBeOnTheScreen();
});

test("while the people list is missing it leaves the name out and keeps the time", async () => {
  const input = props();
  input.isOwn = false;
  input.canDelete = true;
  input.onReport = jest.fn();
  const frame = { ...input.frame!, by: null, number: 3 };
  const signed = (namePending: boolean) => ({ frame: { ...frame, namePending }, frames: [{ ...frame, namePending }] });
  const view = await render(<PhotoViewer {...input} {...signed(true)} />);
  expect(screen.queryByText("Unknown photographer")).not.toBeOnTheScreen();
  expect(screen.queryByLabelText(/Unknown photographer/)).not.toBeOnTheScreen();
  const time = formatEventMoment({ timezone: input.timeZone }, frame.photo.createdAt);
  expect(screen.getByText(time)).toBeOnTheScreen();
  expect(screen.getByRole("adjustable").props.accessibilityLabel).toBe(time);
  // The open photo and its place on the strip.
  expect(screen.getAllByLabelText("Photo 3")).toHaveLength(2);

  await view.rerender(<PhotoViewer {...input} {...signed(false)} />);
  expect(screen.getByText("Unknown photographer")).toBeOnTheScreen();
  expect(screen.getByLabelText("Photo by Unknown photographer")).toBeOnTheScreen();
  expect(screen.getByLabelText("Photo 3, by Unknown photographer")).toBeOnTheScreen();
});

test("a frame kept by a deleted account is signed as one, not as an unknown photographer", async () => {
  const input = props();
  input.isOwn = false;
  input.canDelete = true;
  input.onReport = jest.fn();
  input.frame = { ...input.frame!, photo: buildPhoto({ addedById: null }), by: null, deleted: true };
  input.frames = [input.frame];
  await render(<PhotoViewer {...input} />);
  expect(screen.getByRole("adjustable").props.accessibilityLabel).toMatch(/^Deleted account · /);
  expect(screen.getByLabelText("Photo by Deleted account")).toBeOnTheScreen();
  expect(screen.getByTestId("deleted-avatar", { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.queryByText("Unknown photographer", { includeHiddenElements: true })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "More" }));
  expect(screen.getByRole("button", { name: "Delete this photo" })).toBeOnTheScreen();
  expect(screen.queryByText("Photo from a deleted account")).not.toBeOnTheScreen();
});

test("the uploader's portrait sits in the header next to their name", async () => {
  const input = props();
  input.frame = {
    ...input.frame!,
    by: "Grace",
    uploader: {
      userId: "user-2",
      name: "Grace Lee",
      avatarUrl: "https://img/grace",
      username: "grace",
      accessLevel: "PARTICIPANT",
      isBlockedByCaller: false,
    },
  };
  input.frames = [input.frame];
  input.isOwn = false;
  input.onReport = jest.fn();
  await render(<PhotoViewer {...input} />);
  expect(screen.getByTestId("avatar-image", { includeHiddenElements: true })).toHaveProp(
    "source",
    expect.arrayContaining([expect.objectContaining({ uri: "https://img/grace" })]),
  );
  expect(screen.getByRole("button", { name: "Close photo" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "More" })).toBeOnTheScreen();
});

test("hides More when the sheet would have no actions", async () => {
  const input = props();
  input.canDelete = false;
  input.isOwn = true;
  await render(<PhotoViewer {...input} />);
  expect(screen.getByRole("button", { name: "Save to Photos" })).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Share" })).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "More" })).not.toBeOnTheScreen();
});

test("on your own photo Delete takes More's place, since the menu would hold nothing else", async () => {
  const input = props();
  input.canDelete = true;
  await render(<PhotoViewer {...input} />);
  expect(screen.queryByRole("button", { name: "More" })).not.toBeOnTheScreen();
  const remove = screen.getByRole("button", { name: "Delete for everyone" });
  expect(remove).toHaveTextContent("Delete");
  await userEvent.setup().press(remove);
  expect(input.onDelete).toHaveBeenCalledTimes(1);
});

test("tells when a photo was added on the event's clock, without naming the place", async () => {
  const input = props();
  input.frame!.photo.createdAt = "2026-07-08T05:12:00.000Z";
  // Nepal is a quarter of an hour off every other clock, so no phone running this test shares it.
  await render(<PhotoViewer {...input} timeZone="Asia/Kathmandu" />);

  expect(screen.getByText(/Wed, 8 Jul( 2026)?, 10:57/)).toBeOnTheScreen();
  expect(screen.queryByText(/Kathmandu/)).toBeNull();
});

test.each([
  ["ios", 1],
  // Android closes the right one, so the photo goes at once.
  ["android", 0],
] as const)("on %s, a photo taken away while it is shared", async (os, kept) => {
  jest.replaceProperty(Platform, "OS", os);
  const input = props();
  let answer = () => {};
  await render(<PhotoViewer {...input} />);
  await act(async () => void overModals(() => new Promise<void>((resolve) => (answer = resolve))));
  await screen.rerender(<PhotoViewer {...input} frame={null} frames={[]} />);
  expect(screen.queryAllByTestId("photo-viewer-dialog")).toHaveLength(kept);

  await act(async () => answer());
  expect(screen.queryByTestId("photo-viewer-dialog")).toBeNull();
  jest.restoreAllMocks();
});
