import { render, screen } from "@testing-library/react-native";
import { buildParticipant } from "../testing/fixtures";
import { EventFaces, facesWidth, pickFaces } from "./event-faces";

const people = (count: number) =>
  Array.from({ length: count }, (_, i) => buildParticipant({ userId: `user-${i}`, accessLevel: "PARTICIPANT" }));

test.each([
  [1, 1, 0],
  [2, 2, 0],
  [4, 4, 0],
  [5, 3, 2],
  [937, 3, 934],
])("%i people show %i faces and %i more", (count, faces, more) => {
  const picked = pickFaces(people(count), count);
  expect(picked.faces).toHaveLength(faces);
  expect(picked).toMatchObject({ empty: 0, more });
});

test.each([
  [30, 3, 2, 28],
  [30, 2, 1, 29],
  [4, 3, 2, 2],
  [3, 2, 1, 2],
  [2, 2, 2, 0],
])("%i people in %i places show %i faces and %i more", (count, places, faces, more) => {
  const picked = pickFaces(people(count), count, places);
  expect(picked.faces).toHaveLength(faces);
  expect(picked).toMatchObject({ empty: 0, more });
});

// The widths the classes of the row add up to on a phone.
test.each([
  [1, 4, 28.5],
  [2, 4, 48.25],
  [4, 4, 87.75],
  [30, 4, 97.15],
  [30, 3, 77.4],
  [30, 2, 57.65],
])("%i people in %i places are %d points wide", (count, places, width) => {
  expect(facesWidth(count, places)).toBeCloseTo(width);
});

test("the host comes first, then people with a picture", () => {
  const [plain, pictured, host] = people(3);
  pictured.avatarUrl = "https://cdn.example.com/face.jpg";
  host.accessLevel = "ORGANIZER";
  expect(pickFaces([plain, pictured, host], 3).faces).toEqual([host, pictured, plain]);
});

test("the places are there before the people load", async () => {
  await render(<EventFaces people={[]} count={12} />);
  const hidden = { includeHiddenElements: true };
  expect(screen.getAllByTestId("event-face-empty", hidden)).toHaveLength(3);
  expect(screen.getByText("+9", hidden)).toBeOnTheScreen();
  // The circle around it doesn't grow with the phone's text size.
  expect(screen.getByText("+9", hidden).parent).toHaveProp("allowFontScaling", false);
});
