import { clearSharedFiles } from "./shared-files";

const mockList = jest.fn();
const mockDelete = jest.fn();

jest.mock("expo-file-system", () => {
  class File {
    name = "";
    delete = () => mockDelete(this.name);
  }
  return { File, Paths: { cache: { list: () => mockList() } } };
});

const { File } = jest.requireMock<{ File: new () => object }>("expo-file-system");
const file = (name: string) => Object.assign(new File(), { name });

beforeEach(() => {
  mockList.mockReset();
  mockDelete.mockReset();
});

test("deletes what was shared and leaves everything else in the cache", () => {
  mockList.mockReturnValue([
    file("everglow-share-photo-1-1.jpg"),
    file("everglow-photo-2-2.jpg"),
    { name: "everglow-share-folder" },
    file("everglow-share-photo-3-3.heic"),
  ]);
  clearSharedFiles();
  expect(mockDelete.mock.calls).toEqual([["everglow-share-photo-1-1.jpg"], ["everglow-share-photo-3-3.heic"]]);
});

test("one file that can't be deleted doesn't keep the others", () => {
  mockList.mockReturnValue([file("everglow-share-a.jpg"), file("everglow-share-b.jpg")]);
  mockDelete.mockImplementationOnce(() => {
    throw new Error("gone");
  });
  clearSharedFiles();
  expect(mockDelete).toHaveBeenCalledTimes(2);
});

test("a cache that can't be read doesn't stop the sign-out", () => {
  mockList.mockImplementation(() => {
    throw new Error("no cache");
  });
  expect(clearSharedFiles).not.toThrow();
});
