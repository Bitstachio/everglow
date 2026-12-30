import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { overModals } from "@/lib/phone-sheet";
import { goBack, openOver, renderRoutes } from "@/testing/render-routes";
import { settleSheet } from "@/testing/settle-sheet";
import { act, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { useEffect, useState, type ComponentType } from "react";
import { Platform, Text, TextInput } from "react-native";
import { PageModal } from "./page-modal";

jest.mock("@/hooks/use-reduce-motion", () => ({ useReduceMotion: () => true }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
// As on an iPhone: a modal that was told to go stays mounted until the phone says that it has gone.
jest.mock("react-native/Libraries/Modal/Modal", () => {
  const { useState } = jest.requireActual<typeof import("react")>("react");
  const { Platform: Phone, View } = jest.requireActual<typeof import("react-native")>("react-native");
  const Modal = ({ visible, onDismiss, ...rest }: import("react-native").ModalProps) => {
    const [mounted, setMounted] = useState(visible);
    if (visible && !mounted) setMounted(true);
    if (!visible && (!mounted || Phone.OS !== "ios")) return null;
    const dismissed = () => {
      setMounted(false);
      (onDismiss as (() => void) | undefined)?.();
    };
    return <View {...rest} {...{ visible, onDismiss: dismissed }} />;
  };
  return { __esModule: true, default: Modal };
});
jest.mock("react-native-worklets", () => jest.requireActual("react-native-worklets/src/mock"));

const Blank = () => null;
const onClosed = jest.fn();
const sheetPage = { setOpen: (_open: boolean) => {} };

/** A page with one sheet, which keeps the text typed in it as the screens do. */
const SheetPage = () => {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState("");
  useEffect(() => {
    sheetPage.setOpen = setOpen;
  }, []);
  return (
    <BottomSheet
      testID="sheet"
      visible={open}
      onClose={() => setOpen(false)}
      onClosed={onClosed}
      kind="task"
      title="Edit name"
    >
      <TextInput accessibilityLabel="Name" value={text} onChangeText={setText} />
    </BottomSheet>
  );
};

const onOuterDismiss = jest.fn();
const TwoModalsPage = () => (
  <PageModal testID="outer" visible onDismiss={onOuterDismiss}>
    <PageModal testID="inner" visible>
      <Text>Delete?</Text>
    </PageModal>
  </PageModal>
);

const open = (page: ComponentType) => renderRoutes({ index: page, other: Blank, another: Blank }, "/");
const modal = (testID: string) => screen.queryByTestId(testID, { includeHiddenElements: true });
const isShown = (testID: string) => modal(testID)?.props.visible === true;
/** The iPhone says that a modal has gone. */
const dismissed = (testID: string) => act(async () => modal(testID)?.props.onDismiss());
const setOpen = (isOpen: boolean) => act(async () => sheetPage.setOpen(isOpen));
const slidOut = () => waitFor(() => expect(isShown("sheet")).toBe(false));

beforeEach(() => {
  onClosed.mockClear();
  onOuterDismiss.mockClear();
});
afterEach(() => jest.restoreAllMocks());

test("an open sheet makes way for a page opened over it, and is back with what was typed", async () => {
  await open(SheetPage);
  await settleSheet("sheet");
  await userEvent.setup().type(screen.getByLabelText("Name"), "Lake house");

  await openOver("/other");
  expect(isShown("sheet")).toBe(false);
  await dismissed("sheet");
  await openOver("/another");
  await goBack();
  expect(isShown("sheet")).toBe(false);

  await goBack();
  expect(isShown("sheet")).toBe(true);
  expect(screen.getByLabelText("Name")).toHaveProp("value", "Lake house");
  // In its place at once: it doesn't slide up a second time.
  expect(screen.getByTestId("sheet-surface")).toHaveProp("pointerEvents", "auto");
  expect(onClosed).not.toHaveBeenCalled();
});

test("a sheet that is closing goes on closing when it opens a page", async () => {
  await open(SheetPage);
  await settleSheet("sheet");
  await act(async () => {
    sheetPage.setOpen(false);
    router.push("/other");
  });
  expect(isShown("sheet")).toBe(true);
  await slidOut();
  await dismissed("sheet");
  expect(onClosed).toHaveBeenCalledTimes(1);
});

test("a sheet that opens while another page is in front waits for its own", async () => {
  await open(SheetPage);
  await setOpen(false);
  await slidOut();
  await dismissed("sheet");
  await openOver("/other");
  await setOpen(true);
  expect(isShown("sheet")).toBe(false);

  await goBack();
  expect(isShown("sheet")).toBe(true);
});

test("a sheet closed while another page is in front still says that it has closed", async () => {
  await open(SheetPage);
  await openOver("/other");
  await dismissed("sheet");
  expect(onClosed).not.toHaveBeenCalled();

  await setOpen(false);
  await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
  expect(isShown("sheet")).toBe(false);
});

test("on an iPhone a modal waits until the one inside it has gone", async () => {
  await open(TwoModalsPage);
  await openOver("/other");
  expect([isShown("outer"), isShown("inner")]).toEqual([true, false]);

  await dismissed("inner");
  expect(isShown("outer")).toBe(false);
  await dismissed("outer");
  expect(onOuterDismiss).not.toHaveBeenCalled();

  await goBack();
  expect([isShown("outer"), isShown("inner")]).toEqual([true, true]);
});

/** The share sheet, open until the returned function is called. */
const openShareSheet = async () => {
  let close = () => {};
  await act(async () => void overModals(() => new Promise<void>((resolve) => (close = resolve))));
  return () => act(async () => close());
};

// The iPhone would close the share sheet instead and leave the modal standing, empty.
test("on an iPhone a modal under the share sheet waits until that has answered", async () => {
  await open(SheetPage);
  const closeShareSheet = await openShareSheet();
  await openOver("/other");
  expect(isShown("sheet")).toBe(true);

  await closeShareSheet();
  expect(isShown("sheet")).toBe(false);
  await dismissed("sheet");
  await goBack();
  expect(isShown("sheet")).toBe(true);
});

test("a share sheet on the page in front doesn't bring back the modal underneath", async () => {
  await open(SheetPage);
  await openOver("/other");
  const closeFirst = await openShareSheet();
  expect(isShown("sheet")).toBe(false);
  await closeFirst();

  // Nor one that was opened while its page was covered.
  await setOpen(false);
  await setOpen(true);
  const closeShareSheet = await openShareSheet();
  expect(isShown("sheet")).toBe(false);
  await closeShareSheet();
});

test("on Android, which doesn't say so, both go at once", async () => {
  jest.replaceProperty(Platform, "OS", "android");
  await open(TwoModalsPage);
  await openOver("/other");
  expect(isShown("outer")).toBe(false);
});

test("outside a page it is simply open", async () => {
  await render(
    <PageModal testID="outer" visible>
      <Text>Hello</Text>
    </PageModal>,
  );
  expect(isShown("outer")).toBe(true);
});
