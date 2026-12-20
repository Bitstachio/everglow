import { BadRequestException } from "@nestjs/common";
import { Equals, IsInt, IsOptional, IsString } from "class-validator";
import { RequestValidationPipe } from "./request-validation.pipe";

class ExampleDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsInt()
  count?: number;

  @IsOptional()
  @Equals(true)
  accepted?: true;
}

describe("RequestValidationPipe", () => {
  const pipe = new RequestValidationPipe();
  const check = (value: unknown) => pipe.transform(value, { type: "body", metatype: ExampleDto });

  it("returns an instance of the DTO", async () => {
    const dto = await check({ title: "Party", count: 2, accepted: true });

    expect(dto).toBeInstanceOf(ExampleDto);
    expect(dto).toEqual({ title: "Party", count: 2, accepted: true });
  });

  it.each([
    ["a number as text", { title: 5 }],
    ["an object as text", { title: {} }],
    ["text as a number", { title: "a", count: "2" }],
    ["yes as a number", { title: "a", count: true }],
    ['"true" as a yes', { title: "a", accepted: "true" }],
    ['"false" as a yes', { title: "a", accepted: "false" }],
    ["1 as a yes", { title: "a", accepted: 1 }],
    ["a field the DTO does not have", { title: "a", role: "ADMIN" }],
    ["a replaced constructor", JSON.parse('{"title":5,"constructor":{}}')],
  ])("refuses %s", async (_label, body) => {
    await expect(check(body)).rejects.toThrow(BadRequestException);
  });

  it("refuses a list instead of an object, empty or not", async () => {
    await expect(check([])).rejects.toThrow(BadRequestException);
    await expect(check([{ title: "a" }])).rejects.toThrow(BadRequestException);
  });

  it("refuses a body nested far too deep without walking all of it", async () => {
    const depth = 45_000;
    const body: unknown = JSON.parse(`{"title":${"[".repeat(depth)}${"]".repeat(depth)}}`);

    await expect(check(body)).rejects.toThrow(BadRequestException);
  });
});
