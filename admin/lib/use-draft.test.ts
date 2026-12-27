import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDraft, useHasDraft, useIsReady } from "@/lib/use-draft";

const sample = { title: "", labels: [] as string[] };
let count = 0;
/** Each test its own, because drafts outlive a component. */
const newKey = () => `sample-${++count}`;
const open = (key: string) => renderHook(() => useDraft(key, sample)).result;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe("useDraft", () => {
  it("is still there for whoever opens the same thing again", () => {
    const key = newKey();
    const first = open(key);
    expect(first.current[0]).toBeNull();
    act(() => first.current[1]({ title: "Half a sen", labels: ["a"] }));
    cleanup();
    expect(open(key).current[0]).toEqual({ title: "Half a sen", labels: ["a"] });
    expect(sessionStorage.getItem(`draft:${key}`)).toContain("Half a sen");
    expect(open(newKey()).current[0]).toBeNull();
    expect(renderHook(useHasDraft).result.current).toBe(true);
  });

  it("is gone once it is saved", () => {
    const key = newKey();
    const draft = open(key);
    act(() => draft.current[1]({ title: "Saved", labels: [] }));
    act(() => draft.current[1](null));
    expect(draft.current[0]).toBeNull();
    expect(sessionStorage.length).toBe(0);
    expect(renderHook(useHasDraft).result.current).toBe(false);
  });

  it.each(["{", "null", '"text"', '{"title":1,"labels":[]}', '{"title":"Old shape"}'])("ignores %s", (stored) => {
    const key = newKey();
    sessionStorage.setItem(`draft:${key}`, stored);
    expect(open(key).current[0]).toBeNull();
  });

  it("works without storage", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("The quota has been exceeded.");
    });
    const draft = open(newKey());
    act(() => draft.current[1]({ title: "Kept", labels: [] }));
    expect(draft.current[0]?.title).toBe("Kept");
  });
});

describe("useIsReady", () => {
  it("is false in what the server sends, and true once the page runs", () => {
    const Form = () => createElement("form", { inert: !useIsReady() });
    expect(renderToString(createElement(Form))).toContain("inert");
    expect(renderHook(useIsReady).result.current).toBe(true);
  });
});
