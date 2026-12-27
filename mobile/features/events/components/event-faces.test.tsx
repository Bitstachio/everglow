import { render, screen } from "@testing-library/react-native";
import { buildParticipant } from "../testing/fixtures";
import { EventFaces, pickFaces } from "./event-faces";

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
