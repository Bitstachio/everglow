import { peopleRow } from "./people-row";

const person = (userId: string, name: string, username = userId) => ({ userId, name, username, avatarUrl: null });

const sam = person("u-sam", "Sam Rivera");
const jo = person("u-jo", "Jo");
const ana = person("u-ana", "Ana Lopez");
const you = person("u-you", "Mehr");

test("names the first two others by first name and counts the rest", () => {
  const row = peopleRow([you, sam, jo, ana], "u-you");
  expect(row.named).toEqual(["Sam", "Jo"]);
  expect(row.rest).toBe(1);
});

test("never names you, and puts your face after everyone else's", () => {
  const row = peopleRow([you, sam], "u-you");
  expect(row.named).toEqual(["Sam"]);
  expect(row.rest).toBe(0);
  expect(row.faces.map((face) => face.userId)).toEqual(["u-sam", "u-you"]);
});

test("alone on the roll there is nobody to name", () => {
  const row = peopleRow([you], "u-you");
  expect(row.named).toEqual([]);
  expect(row.rest).toBe(0);
  expect(row.faces).toHaveLength(1);
});

test("shows at most five faces", () => {
  const crowd = Array.from({ length: 8 }, (_, i) => person(`u-${i}`, `Guest ${i}`));
  expect(peopleRow([you, ...crowd], "u-you").faces).toHaveLength(5);
});

test("falls back to the username when the name is blank", () => {
  expect(peopleRow([person("u-1", "  ", "lake_sam")], undefined).named).toEqual(["lake_sam"]);
});
