import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Differences } from "./Differences";
import { forecast } from "./compute";
import { Growth } from "./Growth";
import { growthPair, stages } from "./growth";
import { StudyContext } from "./StudyContext";
import { readExperiment, writeExperiment } from "./experiment";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => { vi.unstubAllGlobals(); });

it.each(stages)("preserves the $title comparison when shared", stage => {
  const pair = growthPair(stage, stage.rate, stage.kind === "services" ? 2 : 10);
  const copy = readExperiment(writeExperiment(pair, "test")).pair;
  expect(copy.workload).toEqual(pair.workload);
  expect(copy.b.policy).toEqual(pair.b.policy);
  expect(copy.b.topology).toEqual(pair.b.topology);
  const expected = stage.kind === "services" ? 8 : 12;
  for (const arm of [pair.a, pair.b]) {
    expect(arm.topology.nodes.reduce((sum, n) => sum + (n.service?.instances ?? 0), 0)).toBe(expected);
  }
});

function respond() {
  return Promise.resolve(Response.json({
    total: { arrivals: 10, failed: 0, completed: 9 },
    frames: [{ arrivals: 10 }], queueArrivals: 10,
    endpoints: { catalog: { arrivals: 10, completed: 9, failed: 0, p99: 20 } },
    queues: { jobs: { accepted: 4, failed: 0, processed: 2, inFlight: 1, waiting: 1, completionP99Ms: 2500 } },
  }));
}

it("reruns the operation mix and carries the exact workload into Study", async () => {
  vi.stubGlobal("fetch", respond);
  const play = vi.fn<(pair: ReturnType<typeof growthPair>) => void>();
  render(<StudyContext.Provider value={play}><Growth>Lab</Growth></StudyContext.Provider>);
  await screen.findByText(/completion p99 2500/);
  fireEvent.click(screen.getByText(/6 · Modular/));
  fireEvent.change(screen.getByLabelText("Reports"), { target: { value: "4" } });
  fireEvent.change(screen.getByLabelText("Requests / s"), { target: { value: "100" } });
  fireEvent.click(await screen.findByText(/Edit this run/));
  expect(play.mock.calls[0]?.[0]).toMatchObject({
    workload: { rateRps: 100, operations: [{ share: 0.88 }, { share: 0.08 }, { share: 0.04 }] },
    prices: { volume: 262.8 },
  });
  fireEvent.click(screen.getByText(/1 · Index/));
  await screen.findByText(/Edit this run/);
  expect(screen.getByText("A · Table scan")).toBeDefined();
});

it("exposes failed simulations and lets the reader switch to capacity planning", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("unavailable")));
  render(<Growth>Lab</Growth>);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText(/Autoscaling & compute/));
  expect(screen.getByText(/24,000 requests exceed/)).toBeDefined();
  fireEvent.change(screen.getByLabelText(/Scale delay/), { target: { value: "0" } });
  expect(screen.getByText(/During scale-out, 0 requests/)).toBeDefined();
});

it("models time-weighted billing separately from shortfalls during scale-out", () => {
  const plan = forecast(100, 100, 4, 5);
  expect(plan.scaled).toBeCloseTo((2 * 20 + 15 * 4) * 730 / 24 * 0.04937);
  expect(plan.excess).toBe(24000);
  expect(plan.server).toBeCloseTo((20 + 8 * 4) * 730 / 24 * 0.096);
  expect(plan.lambda).toBeCloseTo(25 * 730 * 3600 * (0.0000002 + 0.2 * 0.0000166667));
  expect(forecast(1, 20, 1, 0).cheapest).toBe("Lambda");
  expect(forecast(100, 100, 4, 0).scaled).toBe(plan.scaled);
});

it("identifies the only policy change in the hot key study", () => {
  render(<Differences pair={growthPair(stages[3], 500, 10)} examples={false} edit={undefined} />);
  expect(screen.getByText("1 difference between A and B")).toBeDefined();
  expect(screen.getByRole("row", {name: "Shard traffic Uniform 25% hot key"})).toBeDefined();
});
