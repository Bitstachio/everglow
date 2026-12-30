import { MaxTextScale } from "@/constants/text-scale";
import { render, screen } from "@testing-library/react-native";
import { PaperField } from "./lab-paper";

type Files = { readFileSync: (path: string, encoding: "utf8") => string };
const css = jest.requireActual<Files>("fs").readFileSync("app/global.css", "utf8");

/** A spacing class in points: a step is 3.5, and `pb-[2px]` is 2. */
const spacing = (className: string, name: string) => {
  const [, exact, steps] = new RegExp(`(?:^| )${name}-(?:\\[([\\d.]+)px\\]|([\\d.]+))(?: |$)`).exec(className) ?? [];
  return exact ? Number(exact) : Number(steps ?? 0) * 3.5;
};

/** The handwriting's own measures, as a share of its size: where its line sits, and how far letters reach from it. */
const ABOVE_MIDDLE = 0.3;
const REACH_UP = 0.9; // "Å". A Chinese letter needs 0.82.
const REACH_DOWN = 0.22; // "Ç" and "ğ". "g" and "y" need 0.15.

/** The room for letters above and below the written line, inside the text's own box, where they are drawn. */
const written = (text: string, scale: number) => {
  const { className } = screen.getByText(text).props;
  const token = /text-(filled-in[\w-]*)/.exec(className)![1];
  const [, height, size] = new RegExp(`--text-${token}--line-height: calc\\((\\d+) / (\\d+)\\)`).exec(css)!.map(Number);
  const baseline = height / 2 + ABOVE_MIDDLE * size;
  return {
    size: size * scale,
    lineHeight: height * scale,
    above: spacing(className, "pt") + baseline * scale,
    below: (height - baseline) * scale + spacing(className, "pb"),
    // What the text takes in the row: its margins give back the room it borrows from the row's padding.
    takes:
      spacing(className, "pt") +
      height +
      spacing(className, "pb") -
      spacing(className, "-mt") -
      spacing(className, "-mb"),
  };
};

test.each([
  { what: "a row", lead: false, largest: MaxTextScale.bar },
  { what: "the event's name", lead: true, largest: MaxTextScale.bigName },
])("no letter of $what is cut at the top or the bottom, accents and Chinese letters included", async (row) => {
  await render(<PaperField label="From" value="Åsa Çağlayan" lead={row.lead} />);
  for (const scale of [1, row.largest]) {
    const { size, lineHeight, above, below } = written("Åsa Çağlayan", scale);
    expect(lineHeight).toBeGreaterThanOrEqual(size);
    expect(above).toBeGreaterThanOrEqual(REACH_UP * size);
    expect(below).toBeGreaterThanOrEqual(REACH_DOWN * size);
  }
});

test("a written line keeps its height in the row", async () => {
  await render(
    <>
      <PaperField label="From" value="Sam" />
      <PaperField label="Event" value="Wedding" lead />
    </>,
  );
  expect(written("Sam", 1).takes).toBeCloseTo(26);
  expect(written("Wedding", 1).takes).toBeCloseTo(40);
});
