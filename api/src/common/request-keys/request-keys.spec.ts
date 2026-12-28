import { Prisma } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { claimRequestKey, hashRequestDetails, recordRequestKeyResource, REQUEST_KEY_SCOPES } from "./request-keys";

describe("request keys", () => {
  const id = { userId: "user-1", scope: REQUEST_KEY_SCOPES.EVENT_CREATE, key: "0b0a4a3e-5f0c-4c57-9a35-6f1d1a5e9c11" };
  const hash = hashRequestDetails(["Garden party", null]);
  let tx: DeepMockProxy<Prisma.TransactionClient>;

  beforeEach(() => {
    tx = mockDeep<Prisma.TransactionClient>();
  });

  it("hashes the details in their order, so another order is another request", () => {
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRequestDetails(["Garden party", null])).toBe(hash);
    expect(hashRequestDetails([null, "Garden party"])).not.toBe(hash);
  });

  it("claims a key nobody has used", async () => {
    tx.requestKey.createMany.mockResolvedValue({ count: 1 });

    await expect(claimRequestKey(tx, id, hash)).resolves.toEqual({ claimed: true });
    expect(tx.requestKey.createMany).toHaveBeenCalledWith({
      data: [{ ...id, detailsHash: hash }],
      skipDuplicates: true,
    });
    expect(tx.requestKey.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it.each([
    ["the same details", hash, true],
    ["other details", hashRequestDetails(["Winter BBQ", null]), false],
  ])("says what an earlier request with %s made", async (_, earlierHash, sameDetails) => {
    tx.requestKey.createMany.mockResolvedValue({ count: 0 });
    tx.requestKey.findUniqueOrThrow.mockResolvedValue({
      ...id,
      detailsHash: earlierHash,
      resourceId: "event-1",
      createdAt: new Date(),
    });

    await expect(claimRequestKey(tx, id, hash)).resolves.toEqual({
      claimed: false,
      resourceId: "event-1",
      sameDetails,
    });
    expect(tx.requestKey.findUniqueOrThrow).toHaveBeenCalledWith({ where: { userId_scope_key: id } });
  });

  it("ties a claimed key to what it made", async () => {
    await recordRequestKeyResource(tx, id, "event-1");

    expect(tx.requestKey.update).toHaveBeenCalledWith({
      where: { userId_scope_key: id },
      data: { resourceId: "event-1" },
    });
  });
});
