/* eslint-disable no-restricted-syntax -- Native File/Directory APIs require constructable filesystem test doubles. */
import {
  forgetOpenPick,
  noteOpenPick,
  persistUploadQueues,
  restoreUploadQueues,
  retainUploadFiles,
  removeUploadStorage,
  takeCutOffPick,
} from "./upload-queue-storage";
import type { UploadQueue, UploadItem } from "./upload-queue";
import { LOCATED_JPG } from "../testing/located-photos";

const mockFiles = new Map<string, string>();
const mockDirectories = new Set<string>();
/** Every part of a file the app asked for. */
const mockReads: { at: number; length: number }[] = [];
/** The app's own folder, which iOS can move with an update. */
let mockDocuments = "file://private";
jest.mock("expo-file-system", () => {
  const uri = (parts: ({ uri: string } | string)[]) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri).replace(/\/+$/, "")).join("/");
  class File {
    uri: string;
    constructor(...parts: ({ uri: string } | string)[]) {
      this.uri = uri(parts);
    }
    get name() {
      return this.uri.split("/").pop()!;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    write(text: string) {
      mockFiles.set(this.uri, text);
    }
    textSync() {
      if (!this.exists) throw new Error("Missing");
      return mockFiles.get(this.uri)!;
    }
    async copy(destination: File) {
      destination.write(this.textSync());
    }
    /** The file's text is its bytes, one character each. */
    open() {
      const file = this;
      return {
        offset: 0,
        size: file.textSync().length,
        readBytes(length: number) {
          mockReads.push({ at: this.offset, length });
          return Uint8Array.from(file.textSync().slice(this.offset, this.offset + length), (char) =>
            char.charCodeAt(0),
          );
        },
        writeBytes(bytes: Uint8Array) {
          const text = file.textSync();
          file.write(
            text.slice(0, this.offset) + String.fromCharCode(...bytes) + text.slice(this.offset + bytes.length),
          );
        },
        close() {},
      };
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: ({ uri: string } | string)[]) {
      this.uri = uri(parts) + "/";
    }
    get exists() {
      return mockDirectories.has(this.uri);
    }
    create() {
      mockDirectories.add(this.uri);
    }
    list() {
      return [...mockFiles.keys()].filter((key) => key.startsWith(this.uri)).map((key) => new File(key));
    }
    delete() {
      this.list().forEach((file) => file.delete());
      mockDirectories.delete(this.uri);
    }
  }
  return {
    File,
    Directory,
    Paths: {
      get document() {
        return mockDocuments;
      },
    },
  };
});

const picked = (): UploadItem => ({
  key: "picked-1",
  name: "Photo",
  uri: "file://picker.jpg",
  contentType: "image/jpeg",
  sizeBytes: 3,
  status: { kind: "waiting" },
});
const queue = (items: UploadItem[]): UploadQueue => ({ items, running: true, closed: null });

beforeEach(() => {
  removeUploadStorage("account-a");
  removeUploadStorage("account-b");
  mockDocuments = "file://private";
  mockFiles.clear();
  mockDirectories.clear();
  mockReads.length = 0;
  mockFiles.set("file://picker.jpg", "jpg");
});

test("retains exact bytes independently of the picker cache and restores interrupted jobs", async () => {
  const files = await retainUploadFiles("account-a", [picked()]);
  files[0]!.minted = { photoId: "reservation", seq: 1 };
  persistUploadQueues("account-a", new Map([["event", queue(files)]]));
  mockFiles.delete("file://picker.jpg");
  const restored = restoreUploadQueues("account-a").get("event")!;
  expect(restored.running).toBe(false);
  expect(restored.items[0]).toMatchObject({
    minted: { photoId: "reservation" },
    status: { kind: "failed", reason: "interrupted" },
  });
  expect(mockFiles.get(restored.items[0]!.uri)).toBe("jpg");
  expect(restoreUploadQueues("account-b").size).toBe(0);
});

test("the copy that goes up has no location; the picked photo keeps its own", async () => {
  mockFiles.set("file://picker.jpg", LOCATED_JPG);

  const [file] = await retainUploadFiles("account-a", [{ ...picked(), sizeBytes: LOCATED_JPG.length }]);

  const copy = mockFiles.get(file!.uri)!;
  const locationTag = "\x88\x25\0\x04";
  expect(LOCATED_JPG).toContain(locationTag);
  expect(copy).not.toContain(locationTag);
  expect(copy).toContain("TestCam");
  // The upload link is signed for this length.
  expect(copy).toHaveLength(LOCATED_JPG.length);
  expect(mockFiles.get("file://picker.jpg")).toBe(LOCATED_JPG);
});

test.each([
  ["a place far past its end", "\0\0\0\x01ftyp\xff\xff\xff\xff\0\0\0\0more"],
  ["a length far past its end", "\0\0\0\x0cftypheic\0\0\0\x01meta\xff\xff\xff\xff\0\0\0\0more"],
  ["a length without end", "\0\0\0\x0cftypheic\0\0\0\0meta"],
  ["a length below zero", "\xff\xd8\xff\xe1\0\0more bytes"],
])("a damaged photo that asks for %s still goes up as it is", async (_what, damaged) => {
  mockFiles.set("file://picker.jpg", damaged);

  const [file] = await retainUploadFiles("account-a", [{ ...picked(), sizeBytes: damaged.length }]);

  expect(mockReads.length).toBeGreaterThan(0);
  expect(mockReads.filter(({ at, length }) => at < 0 || length < 0 || at + length > damaged.length)).toEqual([]);
  expect(mockFiles.get(file!.uri)).toBe(damaged);
});

test("a photo still queued when the app stopped comes back queued, not interrupted", async () => {
  const [queued] = await retainUploadFiles("account-a", [{ ...picked(), requestKey: "key-1" }]);
  persistUploadQueues("account-a", new Map([["event", queue([queued!])]]));

  const restored = restoreUploadQueues("account-a").get("event")!;

  // With its key: the app may have stopped after the API reserved its space and before the answer came.
  expect(restored.items[0]).toMatchObject({ key: "picked-1", requestKey: "key-1", status: { kind: "waiting" } });
  expect(restored.items[0]!.minted).toBeUndefined();
});

test("photos still waiting are there after an app update moved the app's folder", async () => {
  const files = await retainUploadFiles("account-a", [picked(), { ...picked(), key: "picked-2" }]);
  files[1]!.minted = { photoId: "reservation", seq: 1 };
  persistUploadQueues("account-a", new Map([["event", queue(files)]]));
  // A copy no row names, such as from a pick the app was stopped in.
  mockFiles.set("file://private/upload-queue/account-a/picked-3.upload", "left over");
  mockDocuments = "file://moved";
  for (const paths of [mockFiles, mockDirectories]) {
    for (const path of [...paths.keys()].filter((key) => key.startsWith("file://private/"))) {
      const moved = path.replace("file://private/", "file://moved/");
      if (paths instanceof Map) paths.set(moved, paths.get(path)!);
      else paths.add(moved);
      paths.delete(path);
    }
  }

  const { items } = restoreUploadQueues("account-a").get("event")!;

  expect(items.map((entry) => [entry.uri, entry.status.kind])).toEqual([
    ["file://moved/upload-queue/account-a/picked-1.upload", "waiting"],
    ["file://moved/upload-queue/account-a/picked-2.upload", "failed"],
  ]);
  expect(items.map((entry) => mockFiles.get(entry.uri))).toEqual(["jpg", "jpg"]);
  expect([...mockFiles.keys()].filter((key) => key.includes("picked-"))).toHaveLength(2);
});

test("recovers the preceding complete snapshot when the process stops during a write", async () => {
  const files = await retainUploadFiles("account-a", [picked()]);
  persistUploadQueues("account-a", new Map([["event", queue(files)]]));
  persistUploadQueues(
    "account-a",
    new Map([["event", queue([{ ...files[0]!, status: { kind: "sending", bytesSent: 2 } }])]]),
  );
  const latest = [...mockFiles.keys()]
    .filter((key) => key.includes("jobs-"))
    .sort()
    .at(-1)!;
  mockFiles.set(latest, '{"version":');
  expect(restoreUploadQueues("account-a").get("event")?.items).toHaveLength(1);
});

test("an unavailable picked file keeps its failure after restart without blocking valid files", async () => {
  const unavailable: UploadItem = {
    ...picked(),
    key: "picked-2",
    uri: "file://gone.jpg",
    sizeBytes: 0,
    status: { kind: "failed", reason: "missing" },
  };
  const files = await retainUploadFiles("account-a", [unavailable, picked()]);
  persistUploadQueues("account-a", new Map([["event", queue(files)]]));
  const restored = restoreUploadQueues("account-a").get("event")!;
  expect(restored.items[0]).toMatchObject({ key: "picked-2", uri: "", status: { kind: "failed", reason: "missing" } });
  expect(mockFiles.get(restored.items[1]!.uri)).toBe("jpg");
});

test("reads a snapshot holding a photo the roll already had, and leaves that finished row behind", async () => {
  const files = await retainUploadFiles("account-a", [picked(), picked()]);
  persistUploadQueues(
    "account-a",
    new Map([
      [
        "event",
        queue([
          { ...files[0]!, status: { kind: "inEvent", photoId: "kept" } },
          { ...files[1]!, status: { kind: "failed", reason: "connection" } },
        ]),
      ],
    ]),
  );
  const restored = restoreUploadQueues("account-a").get("event")!;
  // The snapshot still parses, so the file that needs Retry comes back; the
  // copy has no Retry or Remove and nothing would ever clear it.
  expect(restored.items.map((entry) => entry.status)).toEqual([{ kind: "failed", reason: "connection" }]);
});

test("does not serialize signed URLs, skips byte-only writes and deletes only the signed-out account", async () => {
  const files = await retainUploadFiles("account-a", [picked()]);
  persistUploadQueues(
    "account-a",
    new Map([["event", queue([{ ...files[0]!, status: { kind: "sending", bytesSent: 1 } }])]]),
  );
  const paths = [...mockFiles.keys()];
  persistUploadQueues(
    "account-a",
    new Map([["event", queue([{ ...files[0]!, status: { kind: "sending", bytesSent: 2 } }])]]),
  );
  expect([...mockFiles.keys()]).toEqual(paths);
  const other = await retainUploadFiles("account-b", [picked()]);
  removeUploadStorage("account-a");
  expect(restoreUploadQueues("account-a").size).toBe(0);
  expect(mockFiles.has(other[0]!.uri)).toBe(true);
});

describe("a pick the app was closed behind", () => {
  afterEach(() => jest.restoreAllMocks());

  test("is told once, and only to the account that was picking", () => {
    noteOpenPick("account-a");
    expect(takeCutOffPick("account-b")).toBe(false);
    expect(takeCutOffPick("account-a")).toBe(true);
    expect(takeCutOffPick("account-a")).toBe(false);
  });

  test("isn't told when the picker answered", () => {
    noteOpenPick("account-a");
    forgetOpenPick("account-a");
    expect(takeCutOffPick("account-a")).toBe(false);
  });

  test("isn't told long after", () => {
    noteOpenPick("account-a");
    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
    expect(takeCutOffPick("account-a")).toBe(false);
  });
});
