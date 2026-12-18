import { CallHandler, ExecutionContext } from "@nestjs/common";
import { lastValueFrom, of } from "rxjs";
import { ResponseInterceptor } from "./response.interceptor";

describe("ResponseInterceptor", () => {
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ url: "/api/v2/users/me" }) }),
  } as unknown as ExecutionContext;

  const wrap = (handlerResult: unknown) =>
    lastValueFrom(new ResponseInterceptor().intercept(context, { handle: () => of(handlerResult) } as CallHandler));

  it("turns an undefined handler result into data: null", async () => {
    const result = await wrap(undefined);

    // Present and null, not absent: the envelope always carries `data`.
    expect(result).toHaveProperty("data", null);
  });

  it('keeps falsy results such as 0, false and "" as data', async () => {
    await expect(wrap(0)).resolves.toMatchObject({ data: 0 });
    await expect(wrap(false)).resolves.toMatchObject({ data: false });
    await expect(wrap("")).resolves.toMatchObject({ data: "" });
  });
});
