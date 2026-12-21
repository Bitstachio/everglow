import { createAnswered, createRefused, createSent, unansweredKey } from "./unanswered-creates";

afterEach(() => createAnswered("picnic", unansweredKey("picnic") ?? ""));

test("forgets the key when the only try was refused", () => {
  createSent("picnic", "key-1");
  createRefused("picnic", "key-1");
  expect(unansweredKey("picnic")).toBeUndefined();
});

test("keeps the key when one of two tries was refused, whichever form sent it", () => {
  createSent("picnic", "key-1");
  createSent("picnic", "key-1");
  createRefused("picnic", "key-1");
  expect(unansweredKey("picnic")).toBe("key-1");
});

test("forgets the key once the event is known, whatever else is on its way", () => {
  createSent("picnic", "key-1");
  createSent("picnic", "key-1");
  createAnswered("picnic", "key-1");
  createRefused("picnic", "key-1");
  expect(unansweredKey("picnic")).toBeUndefined();
});

test("leaves a newer key alone when a late answer about an older one comes", () => {
  createSent("picnic", "key-2");
  createRefused("picnic", "key-1");
  createAnswered("picnic", "key-1");
  expect(unansweredKey("picnic")).toBe("key-2");
});
