import { render } from "@testing-library/react-native";
import { FilmGrain } from "./film-grain";

test("lays grain over the screen without taking touches", async () => {
  const { toJSON } = await render(<FilmGrain />);
  expect(toJSON()).toMatchObject({
    props: { pointerEvents: "none", importantForAccessibility: "no-hide-descendants" },
  });
});

test("has no blend mode or opacity, so scrolling under it stays cheap", async () => {
  const { toJSON } = await render(<FilmGrain />);
  const tree = JSON.stringify(toJSON());
  expect(tree).toContain('"type":"Image"');
  expect(tree).not.toMatch(/blend|opacity/i);
});
