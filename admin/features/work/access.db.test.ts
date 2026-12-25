import { describe, expect, it } from "vitest";
import { enterWork, requireWrite, stopAgentsOf } from "@/features/work/access";
import { withWorkDatabase } from "@/features/work/database";

const SUBJECT = "google-oauth2|sample";
const dana = { name: "Dana Okafor", username: "dana" };

const members = () => withWorkDatabase((db) => db.member.findMany({ orderBy: { createdAt: "asc" } }));
const addWorkOnly = (data: { deactivatedAt?: Date } = {}) =>
  withWorkDatabase((db) =>
    db.member.create({
      data: { kind: "PERSON", name: "Lena Moreau", handle: "lena", access: "WORK_ONLY", authSubject: SUBJECT, ...data },
    }),
  );

describe("staff", () => {
  it("get a record on their first visit, and the same one after that", async () => {
    const first = await enterWork({ subject: SUBJECT, staff: dana });
    expect(first).toMatchObject({ name: "Dana Okafor", handle: "dana", access: "WHOLE_DASHBOARD" });
    expect(await enterWork({ subject: SUBJECT, staff: dana })).toEqual(first);
    expect(await members()).toHaveLength(1);
  });

  it("get one record when two first visits come at once", async () => {
    const visits = await Promise.all(Array.from({ length: 5 }, () => enterWork({ subject: SUBJECT, staff: dana })));
    expect(new Set(visits.map((visit) => visit.actor.id)).size).toBe(1);
    expect(await members()).toHaveLength(1);
  });

  it("get another handle when theirs is taken", async () => {
    await enterWork({ subject: "google-oauth2|other", staff: dana });
    expect((await enterWork({ subject: SUBJECT, staff: dana })).handle).toBe("dana-2");
  });

  it.each([
    [null, "staff"],
    ["...", "staff"],
    [".dana.", "dana"],
  ])("come in without a name, and with the username %j", async (username, handle) => {
    const visit = await enterWork({ subject: SUBJECT, staff: { name: null, username } });
    expect(visit).toMatchObject({ name: username ?? "Staff member", handle });
  });

  it("keep their handle when their username changes, but show their new name", async () => {
    await enterWork({ subject: SUBJECT, staff: dana });
    const renamed = await enterWork({ subject: SUBJECT, staff: { name: "Dana O.", username: "dana.o" } });
    expect(renamed).toMatchObject({ name: "Dana O.", handle: "dana" });
  });

  it("lose the tracker with their role, and get it back with it", async () => {
    const { actor } = await enterWork({ subject: SUBJECT, staff: dana });
    await expect(enterWork({ subject: SUBJECT, staff: null })).rejects.toMatchObject({ code: "NO_ACCESS" });
    expect((await members())[0]!.deactivatedAt).not.toBeNull();

    expect((await enterWork({ subject: SUBJECT, staff: dana })).actor).toEqual(actor);
    expect((await members())[0]!.deactivatedAt).toBeNull();
  });
});

describe("everyone else", () => {
  it("is refused, and leaves no record", async () => {
    await expect(enterWork({ subject: SUBJECT, staff: null })).rejects.toMatchObject({ code: "NO_ACCESS" });
    expect(await members()).toHaveLength(0);
  });

  it("comes in with a Work Only record", async () => {
    await addWorkOnly();
    expect(await enterWork({ subject: SUBJECT, staff: null })).toMatchObject({ handle: "lena", access: "WORK_ONLY" });
  });

  it("is refused once that record is turned off", async () => {
    await addWorkOnly({ deactivatedAt: new Date() });
    await expect(enterWork({ subject: SUBJECT, staff: null })).rejects.toMatchObject({ code: "NO_ACCESS" });
  });

  it("becomes staff when the API says so", async () => {
    const { id } = await addWorkOnly();
    const visit = await enterWork({ subject: SUBJECT, staff: dana });
    expect(visit).toMatchObject({ actor: { id }, access: "WHOLE_DASHBOARD" });
  });
});

describe("when the API last let someone in", () => {
  const confirmedAt = async () => (await members())[0]?.confirmedAt ?? null;
  const setConfirmedAt = (at: Date) => withWorkDatabase((db) => db.member.updateMany({ data: { confirmedAt: at } }));
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

  it("is kept for staff and for Work Only people", async () => {
    await enterWork({ subject: SUBJECT, staff: dana });
    expect(Date.now() - (await confirmedAt())!.getTime()).toBeLessThan(10_000);
    await withWorkDatabase((db) => db.member.deleteMany());
    await addWorkOnly();
    await enterWork({ subject: SUBJECT, staff: null });
    expect(await confirmedAt()).not.toBeNull();
  });

  it("is written once an hour, not at every page", async () => {
    await enterWork({ subject: SUBJECT, staff: dana });
    const recent = minutesAgo(59);
    await setConfirmedAt(recent);
    await enterWork({ subject: SUBJECT, staff: dana });
    expect(await confirmedAt()).toEqual(recent);
    await setConfirmedAt(minutesAgo(61));
    await enterWork({ subject: SUBJECT, staff: dana });
    expect((await confirmedAt())!.getTime()).toBeGreaterThan(recent.getTime());
  });

  it("isn't touched by a refusal, and is emptied for someone who is suspended", async () => {
    await enterWork({ subject: SUBJECT, staff: dana });
    await stopAgentsOf("google-oauth2|other");
    expect(await confirmedAt()).not.toBeNull();
    await stopAgentsOf(SUBJECT);
    expect(await confirmedAt()).toBeNull();
    await enterWork({ subject: SUBJECT, staff: dana });
    expect(await confirmedAt()).not.toBeNull();
  });
});

describe("requireWrite", () => {
  it("stops an agent that may only read", () => {
    const agent = { kind: "AGENT", id: "agent", actingForId: "person", connectionId: "connection" } as const;
    expect(() => requireWrite({ ...agent, canWrite: false })).toThrow(expect.objectContaining({ code: "READ_ONLY" }));
    expect(() => requireWrite({ ...agent, canWrite: true })).not.toThrow();
    expect(() => requireWrite({ kind: "PERSON", id: "person" })).not.toThrow();
  });
});
