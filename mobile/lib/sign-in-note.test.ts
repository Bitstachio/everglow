/* eslint-disable no-restricted-syntax -- Native File APIs require constructable filesystem test doubles. */
import { askForLoginPage, asksForLoginPage, forgetSignedIn, lastSignedInAs, noteSignedIn } from "./sign-in-note";

const mockFiles = new Map<string, string>();
let mockWriteFails = false;
jest.mock("expo-file-system", () => {
  class File {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join("/");
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    write(text: string) {
      if (mockWriteFails) throw new Error("disk full");
      mockFiles.set(this.uri, text);
    }
    textSync() {
      return mockFiles.get(this.uri)!;
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  }
  return { File, Paths: { document: "file://document" } };
});

beforeEach(() => {
  mockWriteFails = false;
  // Clears what the test before kept in memory too.
  noteSignedIn("auth0|before");
  forgetSignedIn();
  mockFiles.clear();
});

test("keeps who signed in last until the account leaves", () => {
  expect(lastSignedInAs()).toBeUndefined();
  noteSignedIn("auth0|1");
  noteSignedIn("auth0|2");
  expect(lastSignedInAs()).toBe("auth0|2");
  forgetSignedIn();
  expect(mockFiles.size).toBe(0);
});

test("a login page that was asked for stays asked for until someone signs in", () => {
  noteSignedIn("auth0|1");
  askForLoginPage();
  forgetSignedIn();
  expect(asksForLoginPage()).toBe(true);
  expect(lastSignedInAs()).toBeUndefined();
  noteSignedIn("auth0|1");
  expect(asksForLoginPage()).toBe(false);
});

test("a note the disk doesn't take counts until the app closes, and the one before it is gone", () => {
  noteSignedIn("auth0|1");
  mockWriteFails = true;
  noteSignedIn("auth0|2");
  expect(lastSignedInAs()).toBe("auth0|2");
  expect(mockFiles.size).toBe(0);
  askForLoginPage();
  expect(asksForLoginPage()).toBe(true);
});

test.each([["{"], ["null"]])("a file that holds %s is no note", (text) => {
  mockFiles.set("file://document/sign-in.json", text);
  expect(lastSignedInAs()).toBeUndefined();
  expect(asksForLoginPage()).toBe(false);
});
