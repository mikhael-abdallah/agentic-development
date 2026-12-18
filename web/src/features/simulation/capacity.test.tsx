import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { search, type Trial } from "./capacity";
import { CapacityChange } from "./CapacityChange";
import { CapacityPanel } from "./CapacityPanel";
import { demo, incidents } from "./replay";

vi.mock("./client", async original => ({
  ...await original<typeof import("./client")>(), pause: () => Promise.resolve(),
}));

const target = { latency: 200, losses: 1, growth: 2 };

function traffic(rate: number, p99 = rate / 2) {
  return {
    total: { arrivals: 2000, rate: rate - 1 },
    cohort: { p99Ms: p99, pending: 0, failed: 0, pendingAtHorizon: 9, completed: 2000,
      pools: [{id:"cold", queue:0, rejected:0, util:21}, {id:"api", queue:4, rejected:0, util:99}] },
    frames: Array.from({length:40}, () => ({queue:1})),
  };
}

function engine(reply: (rate: number, seed: number) => unknown = rate => traffic(rate)) {
  const requests = vi.fn((_url: string, init: RequestInit) => {
    if (typeof init.body !== "string") throw new Error("Expected a JSON experiment");
    const data = JSON.parse(init.body) as {
      workload: { rateRps: number; seed: number }; experiment: { drainMs: number; incident: string };
    };
    expect(data.experiment.incident).toBe("none");
    expect(data.experiment.drainMs).toBe(2000);
    return Promise.resolve(Response.json(reply(data.workload.rateRps, data.workload.seed)));
  });
  vi.stubGlobal("fetch", requests);
  return requests;
}

const scan = () => ({ workload: demo().workload, arm: demo().a, target });

afterEach(() => { vi.unstubAllGlobals(); });

it("brackets a threshold, halves an initially failing load and validates with disjoint safe seeds", async () => {
  const req = engine();
  const config = scan();
  config.workload.seed = Number.MAX_SAFE_INTEGER;
  config.workload.rateRps = 800;
  const trials: Trial[] = [];
  const result = await search(config, new AbortController().signal, trial => trials.push(trial));
  expect(result).toMatchObject({ confirmed: true, low: 400, high: 412.5 });
  expect(req.mock.calls.length).toBeLessThanOrEqual(37);
  expect(trials[0]?.pressure?.id).toBe("api");
  expect(trials.filter(t => t.checking)).toHaveLength(10);
  expect(new Set(trials.map(t => t.seed)).size).toBe(8);
  expect(config.workload.rateRps).toBe(800);
});

it("treats unresolved arrivals as losses even with excellent successful latency", async () => {
  engine(rate => {
    const report = traffic(rate, 1);
    if (rate > 400) {
      report.cohort.pending = 30;
      report.cohort.completed -= 30;
    }
    return report;
  });
  const trials: Trial[] = [];
  const result = await search(scan(), new AbortController().signal, trial => trials.push(trial));
  expect(result.confirmed).toBe(true);
  expect(trials.some(t => t.cause === "Loss" && t.losses === 1.5)).toBe(true);
});

it("withholds a range if confirmation seeds disagree on queue growth", async () => {
  engine((rate, seed) => {
    const report = traffic(rate, 1);
    if (rate > 400 && seed !== 46) report.frames.fill({ queue: 8 }, 30);
    return report;
  });
  const result = await search(scan(), new AbortController().signal, vi.fn());
  expect(result.confirmed).toBe(false);
  expect(result.message).toMatch(/disagree/);
});

it("caps the workload before the request limit and never claims a maximum at the ceiling", async () => {
  const req = engine(rate => traffic(rate, 1));
  const result = await search(scan(), new AbortController().signal, vi.fn());
  expect(result).toMatchObject({ confirmed: false, low: 10000 });
  expect(req.mock.calls.length).toBeLessThanOrEqual(27);
});

it("refuses insufficient and inconsistent observations, and honors cancellation", async () => {
  engine(() => ({ ...traffic(100), total: { arrivals: 0 } }));
  await expect(search(scan(), new AbortController().signal, vi.fn())).rejects.toThrow(/accounting/);
  engine(() => {
    const report = traffic(100);
    report.total.arrivals = 8;
    report.cohort.completed = 8;
    return report;
  });
  await expect(search(scan(), new AbortController().signal, vi.fn())).rejects.toThrow(/1,000/);
  const controller = new AbortController();
  const req = engine();
  await expect(search(scan(), controller.signal, () => { controller.abort(); })).rejects.toThrow();
  expect(req).toHaveBeenCalledTimes(1);
});

it("shows the bound and evidence for B and clears stale results after a threshold change", async () => {
  engine();
  render(<CapacityPanel pair={demo()} disabled={false} issueFor={() => ""} accept={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Variant"), { target: { value: "B" } });
  fireEvent.click(screen.getByText("Find Breaking Point"));
  await screen.findByText(/req\/s passed/);
  expect(screen.getByText(/pressure at api/)).toBeDefined();
  expect(screen.getByText(/Architecture B/)).toBeDefined();
  fireEvent.change(screen.getByLabelText("p99 limit (ms)"), { target: { value: "150" } });
  expect(screen.queryByText(/req\/s passed/)).toBeNull();
});

it("can stop a search and preserves an explicit inconclusive status on engine errors", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  render(<CapacityPanel pair={demo()} disabled={false} issueFor={() => ""} accept={vi.fn()} />);
  fireEvent.click(screen.getByText("Find Breaking Point"));
  fireEvent.click(screen.getByText("Stop search"));
  expect(screen.getByText(/Partial results/)).toBeDefined();
  fireEvent.click(screen.getByText("Find Breaking Point"));
  await screen.findByText(/Inconclusive/);
});

it("widens the range to previously explored points when one seed fails near the boundary", async () => {
  engine((rate, seed) => traffic(rate, rate > 380 && seed === 45 ? 260 : rate / 2));
  const result = await search(scan(), new AbortController().signal, vi.fn());
  expect(result.confirmed).toBe(true);
  expect(result.message).toMatch(/Wider/);
  expect(result.low).toBeLessThanOrEqual(380);
});

function failures(id: string): Trial[] {
  return Array.from({ length: 5 }, (_, i) => ({ seed: 45 + i, checking: true, rate: 405, p99: 250,
    throughput: 370, cause: "p99", pending: 0, losses: 0, growth: 0, pressure: { id, queue: 15, rejected: 0, util: 99 } }));
}

it("verifies a candidate on the same seeds and never applies it without an explicit action", async () => {
  const req = engine(rate => traffic(rate, 145));
  const pair = demo();
  const accept = vi.fn();
  render(<CapacityChange pair={pair} target={target} failed={failures("api")} accept={accept} />);
  fireEvent.click(screen.getByText(/Test api/));
  await screen.findByText(/All 5 passed/);
  expect(req).toHaveBeenCalledTimes(5);
  expect(accept).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(/Replace B/));
  expect(accept).toHaveBeenCalledWith(expect.objectContaining({
    workload: { ...pair.workload, rateRps: 405, seed: 45 },
    a: pair.a, incident: incidents[6],
  }));
  expect(pair.a.topology.nodes.find(n => n.id === "api")?.service?.instances).toBe(3);
});

it("withholds a replica recommendation for a failed test", async () => {
  engine();
  const accept = vi.fn();
  render(<CapacityChange pair={demo()} target={target} failed={failures("db")} accept={accept} />);
  fireEvent.click(screen.getByText(/Test db/));
  await screen.findByText(/still missed/);
  expect(screen.queryByText(/Replace B/)).toBeNull();
});

it("never revives a cancelled run when switching between comparisons", () => {
  engine();
  const initial = demo();
  const props = { disabled: false, issueFor: () => "", accept: vi.fn() };
  const view = render(<CapacityPanel pair={initial} {...props} />);
  fireEvent.click(screen.getByText("Find Breaking Point"));
  expect(screen.getByText("Stop search")).toBeDefined();
  view.rerender(<CapacityPanel pair={demo()} {...props} />);
  view.rerender(<CapacityPanel pair={initial} {...props} />);
  expect(screen.queryByText("Stop search")).toBeNull();
});

it("uses only the selected arm for capacity validation", () => {
  const pair = demo();
  render(<CapacityPanel pair={pair} disabled={false} accept={vi.fn()}
    issueFor={side => side === "B" ? "Invalid B" : ""} />);
  expect(screen.getByText("Find Breaking Point")).toHaveProperty("disabled", false);
  fireEvent.change(screen.getByLabelText("Variant"), { target: { value: "B" } });
  expect(screen.getByText("Invalid B")).toBeDefined();
  expect(screen.getByText("Find Breaking Point")).toHaveProperty("disabled", true);
});
