import { createAnswered, createRefused, createSent, unansweredKey } from "./unanswered-creates";

afterEach(() => createAnswered("picnic"));

test("forgets the key when the only try was refused", () => {
  createSent("picnic", "key-1");
  createRefused("picnic");
  expect(unansweredKey("picnic")).toBeUndefined();
});

test("keeps the key when one of two tries was refused, whichever form sent it", () => {
  createSent("picnic", "key-1");
  createSent("picnic", "key-1");
  createRefused("picnic");
  expect(unansweredKey("picnic")).toBe("key-1");
});

test("forgets the key once the event is known, whatever else is on its way", () => {
  createSent("picnic", "key-1");
  createSent("picnic", "key-1");
  createAnswered("picnic");
  createRefused("picnic");
  expect(unansweredKey("picnic")).toBeUndefined();
});
