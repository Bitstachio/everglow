import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { CursorPageQueryDto } from "./cursor-page-query.dto";

const cursorErrors = (cursor: string) =>
  validateSync(plainToInstance(CursorPageQueryDto, { cursor })).flatMap((error) =>
    Object.keys(error.constraints ?? {}),
  );

describe("CursorPageQueryDto.cursor", () => {
  it("rejects a cursor of 256 characters and accepts 255", () => {
    expect(cursorErrors("a".repeat(255))).toEqual([]);
    expect(cursorErrors("a".repeat(256))).toEqual(["maxLength"]);
  });
});
