import { describe, expect, it, vi } from "vitest";
import { healthyJobs, verdict } from "@/features/measure/screens/app-health";

vi.mock("next/navigation", () => ({ useRouter: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiGet: vi.fn() }));

const jobs = (...statuses: ("LATE" | "FAILING" | "NOT_SEEN" | "RUNNING" | "HEALTHY" | "SWITCHED_OFF")[]) =>
  statuses.map((status) => ({ status }));

describe("healthyJobs", () => {
  it("leaves out what is switched off, and doesn’t call an unseen job healthy", () => {
    expect(healthyJobs(jobs("LATE", "NOT_SEEN", "RUNNING", "HEALTHY", "SWITCHED_OFF"))).toMatchObject({
      value: "2 of 4",
      children: "Ran on time, and the last run worked. 1 hasn’t been seen yet. 1 is switched off and not counted.",
    });
  });

  it("has no number without jobs", () => {
    expect(healthyJobs([]).value).toBeNull();
  });
});

describe("verdict", () => {
  it("gives no all-clear while the status of a job is newer than this dashboard", () => {
    const [unknown, late] = [job("totals.daily", "UNKNOWN"), job("report.stale_check", "LATE")];
    expect(verdict([unknown]).tone).toBe("amber");
    expect(verdict([unknown, late]).tone).toBe("red");
  });

  const job = (name: string, status: "LATE" | "FAILING" | "NOT_SEEN" | "HEALTHY" | "UNKNOWN") => ({
    job: name,
    status,
  });

  it("names the one job that is late or failing", () => {
    expect(verdict([job("report.stale_check", "LATE"), job("totals.daily", "HEALTHY")])).toMatchObject({
      tone: "red",
      text: "“Check overdue reports” is overdue. It comes first below.",
    });
    expect(verdict([job("totals.daily", "FAILING")]).text).toBe(
      "“Count the day” failed the last time it ran. It comes first below.",
    );
  });

  it("counts them when there are more, so it stays one line", () => {
    expect(verdict([job("report.stale_check", "LATE"), job("totals.daily", "FAILING")]).title).toBe(
      "2 Jobs Need a Look",
    );
  });

  it("doesn’t call an unseen job a problem", () => {
    expect(verdict([job("totals.daily", "NOT_SEEN")]).tone).toBe("green");
  });
});
