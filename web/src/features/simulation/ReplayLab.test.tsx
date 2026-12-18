import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Differences } from "./Differences";
import { ReplayLab, type VariantProps } from "./ReplayLab";
import { ReplayCharts } from "./ReplayCharts";
import { compare, demo, incidents, type Report } from "./replay";

const total = {
  time: 20, arrivals: 30, completed: 20, failed: 10, p50: 7, p95: 15, p99: 22, queue: 3, util: 50, rate: 1,
};
const report: Report = {
  total, frames: [{ ...total, time: 10, completed: 0 }, total], attempts: 34, hedges: 2, retries: 2,
  blocked: 1, shed: 0, joined: 3, misses: 5, calls: { api: 16, db: 6 },
};

function click(name: string) {
  fireEvent.click(screen.getByText(name, { selector: "button" }));
}

function change(text: string, value: string) {
  fireEvent.change(screen.getByLabelText(text), { target: { value } });
}

async function open() {
  const canvas = demo();
  const posts = vi.fn(() => Promise.resolve(Response.json(report)));
  vi.stubGlobal("fetch", posts);
  render(<ReplayLab topology={canvas.a.topology} workload={{ ...canvas.workload, seed: 718 }} />);
  click("Compare A/B");
  await screen.findByText("Full run");
  return posts;
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("paired replay", () => {
  it("distinguishes adjacent 125 microsecond intervals after warmup", () => {
    const pair = demo();
    pair.workload = { ...pair.workload, durationMs: 100, warmupFraction: 0.95 };
    const frames = Array.from({ length: 40 }, (_, i) => ({ ...total, time: 0.095 + (i + 1) * 0.000125 }));
    const run = { ...report, frames, total: { ...total, time: 0.005 } };
    render(<ReplayCharts pair={pair} a={run} b={run} />);
    expect(screen.getAllByText("0.0975s")).toHaveLength(6);
    const slider = screen.getByRole("slider", { name: "Inspect Throughput" });
    expect(slider.getAttribute("aria-valuetext")).toBe("0.095125 seconds");
    fireEvent.focus(slider);
    expect(screen.getByText("0.095125 s")).toBeDefined();
    fireEvent.change(slider, { target: { value: "1" } });
    expect(screen.getByText("0.09525 s")).toBeDefined();
    fireEvent.change(slider, { target: { value: "0" } });
    expect(slider.getAttribute("aria-valuetext")).toBe("0.095125 seconds");
  });

  it("shows and clears the cursor across the initial six charts", async () => {
    const posts = await open();
    expect(posts).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole("slider")).toHaveLength(6);
    const cursor = screen.getByRole("slider", { name: "Inspect Throughput" });
    fireEvent.change(cursor, { target: { value: "1" } });
    expect(screen.getByText("20 s")).toBeDefined();
    fireEvent.change(cursor, { target: { value: "0" } });
    expect(screen.getAllByText("—")).toHaveLength(9);
    fireEvent.pointerLeave(cursor);
  });

  it("keeps two frozen designs and offers one shared workload to both", async () => {
    await open();
    click("Use canvas");
    click("Copy A to B");
    click("Design");
    expect(screen.queryByText("Full run")).toBeNull();
    click("Compare A/B");
    click("Architecture B");
    change("DB shards", "4");
    change("Hedge (ms)", "12");
    change("In-flight cap", "35");
    change("Load balancing", "hash");
    change("Retries", "backoff");
    fireEvent.click(screen.getByLabelText("Circuit breaker"));
    fireEvent.click(screen.getByLabelText("Coalesce cache misses"));
    expect(screen.getByText(/previous run/)).toBeDefined();
    click("Run comparison");
    await screen.findByText(/Consistent hash/);
    const calls = vi.mocked(fetch).mock.calls.slice(2).map(([,init]) =>
      JSON.parse(typeof init?.body === "string" ? init.body : "") as { workload: { seed: number }; experiment: { policy: { shards: number } } });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.workload).toEqual(calls[1]?.workload);
    expect(calls[1]?.workload.seed).toBe(718);
    expect(calls[0]?.experiment.policy.shards).toBe(1);
    expect(calls[1]?.experiment.policy.shards).toBe(4);
  });

  it("validates fault timing and edits the shared workload", async () => {
    await open();
    change("Scenario", "surge");
    change("Start (%)", "70");
    expect(screen.getByRole("alert").textContent).toMatch(/after/);
    change("End (%)", "85");
    change("Base req/s", "142");
    change("Time (ms)", "7300");
    change("Seed", "91");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retargets a new incident and hides irrelevant timing fields", async () => {
    await open();
    change("Scenario", "outage");
    expect(screen.getByLabelText("Incident target")).toBeDefined();
    change("Scenario", "slow");
    expect(screen.getByRole("option", { name: "API West (worker)" })).toBeDefined();
    change("Incident target", "worker");
    click("Use canvas");
    change("Scenario", "expiry");
    expect(screen.queryByLabelText("End (%)")).toBeNull();
    change("Scenario", "none");
    expect(screen.queryByLabelText("Start (%)")).toBeNull();
  });

  it("can reset and run a steady example independently", async () => {
    await open();
    click("Examples");
    await screen.findByRole("button", { name: "Run comparison" });
    change("Scenario", "none");
    click("Reset example");
    click("Run comparison");
    await waitFor(() => { expect(screen.queryByText(/previous run/)).toBeNull(); });
    expect(screen.getByRole("heading", { name: "Steady traffic" })).toBeDefined();
  });

  it("cancels a delayed retry when the other side fails", async () => {
    vi.useFakeTimers();
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("Too many requests", { status: 429 }))
      .mockResolvedValueOnce(Response.json({ error: "Invalid topology" }, { status: 400 }));
    vi.stubGlobal("fetch", send);
    const controller = new AbortController();
    await expect(compare(demo(), controller.signal)).rejects.toThrow("Invalid topology");
    await vi.runAllTimersAsync();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(controller.signal.aborted).toBe(false);
  });

  it("pairs every example and refuses incomparable streams", async () => {
    const signal = new AbortController().signal;
    const mock = vi.fn(() => Promise.resolve(Response.json(report)));
    vi.stubGlobal("fetch", mock);
    for (const incident of incidents) {
      const pair = demo(incident);
      expect((await compare(pair, signal)).pair).toBe(pair);
    }
    mock.mockResolvedValueOnce(Response.json({ ...report, frames: [{ ...total, arrivals: 70 }, total] }));
    await expect(compare(demo(), signal)).rejects.toThrow(/arrival streams/);
  });

  it("keeps the previous results when the engine refuses a run", async () => {
    const posts = await open();
    posts.mockResolvedValueOnce(Response.json({ error: "Too many events" }, { status: 400 }));
    click("Run comparison");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Too many events/);
    expect(screen.getByText("Full run")).toBeDefined();
  });
});

describe("comparison form integrity", () => {
  it("keeps copied topologies until an explicit reset", async () => {
    await open();
    click("Examples");
    await screen.findByRole("button", { name: "Run comparison" });
    change("Scenario", "outage");
    click("Copy A to B");
    click("Architecture B");
    change("Scenario", "none");
    change("Scenario", "outage");
    expect(screen.queryByText("Two pools + replica")).toBeNull();
    click("Reset example");
    expect(screen.getByText("Two pools + replica")).toBeDefined();
  });

  it.each([
    ["DB shards", ""], ["In-flight cap", "1.25"], ["Hedge (ms)", "5001"],
    ["DB shards", "0"], ["In-flight cap", ""], ["Hedge (ms)", ""],
  ])("blocks hidden invalid %s (%s)", async (name, value) => {
    const posts = await open();
    change("Scenario", "none");
    click("Architecture B");
    change(name, value);
    click("Architecture A");
    expect(screen.getByRole("alert").textContent).toMatch(/Architecture B/);
    click("Run comparison");
    expect(posts).toHaveBeenCalledTimes(2);
  });

  it("validates A even when B is shown", async () => {
    await open();
    change("DB shards", "");
    expect(screen.getByText("Invalid value")).toBeDefined();
    click("Architecture B");
    expect(screen.getByRole("alert").textContent).toMatch(/Architecture A/);
    expect(screen.getByRole("button", { name: "Run comparison" }).hasAttribute("disabled")).toBe(true);
  });

  it("submits fractional arrival rates on both sides", async () => {
    const posts = await open();
    for (const rate of [0.001, 0.5, 1.5]) {
      change("Base req/s", String(rate));
      expect(screen.getByLabelText<HTMLInputElement>("Base req/s").checkValidity()).toBe(true);
      click("Run comparison");
      await waitFor(() => { expect(screen.queryByText(/previous run/)).toBeNull(); });
      const bodies = vi.mocked(fetch).mock.calls.slice(-2).map(([, init]) =>
        JSON.parse(typeof init?.body === "string" ? init.body : "") as { workload: { rateRps: number } });
      expect(bodies.map(body => body.workload.rateRps)).toEqual([rate, rate]);
    }
    change("Base req/s", "0.0001");
    expect(screen.getByRole("alert").textContent).toMatch(/arrival rate/);
    expect(posts).toHaveBeenCalledTimes(8);
  });
});

describe("canvas comparison", () => {
  it("keeps a shortcut visible beside a new two-hop path to the same service", () => {
    const pair = demo();
    const { topology } = pair.a;
    const edges = [...topology.edges, { from: "api", to: "worker" }];
    const b = { ...pair.a, topology: { ...topology, edges } };
    const { container } = render(<Differences pair={{ ...pair, b }} examples={false} edit={undefined} />);
    expect(screen.getByText("api → worker")).toBeDefined();
    expect(screen.getByText("Absent")).toBeDefined();
    expect(screen.getByText("Present")).toBeDefined();
    expect(container.querySelector('.rp-arm.rp-b path[d*=" V "]')).not.toBeNull();
  });

  it("flags a change in routing order even when the same destinations remain connected", () => {
    const pair = demo();
    const { topology } = pair.a;
    const edges = [...topology.edges].reverse();
    const b = { ...pair.a, topology: { ...topology, edges } };
    render(<Differences pair={{ ...pair, b }} examples={false} edit={undefined} />);
    expect(screen.getByText("1 difference between A and B")).toBeDefined();
    expect(screen.getByText("lb · Routing order")).toBeDefined();
    expect(screen.getByText("api, worker")).toBeDefined();
    expect(screen.getByText("worker, api")).toBeDefined();
  });

  it("refreshes an untouched variant when only the canvas layout changed", async () => {
    const { a, workload } = demo();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(report))));
    function Editor({ initial }: Readonly<VariantProps>) {
      return <span>API position {initial.positions.get("api")?.x}</span>;
    }
    const props = { topology: a.topology, workload, editor: Editor };
    const { rerender } = render(<ReplayLab {...props} />);
    click("Compare A/B");
    await screen.findByText("Full run");
    click("Design");
    rerender(<ReplayLab {...props} positions={new Map([["api", { x: 815, y: 235 }]])} />);
    click("Compare A/B");
    await waitFor(() => { expect(screen.queryByText(/Replaying/)).toBeNull(); });
    click("Edit B");
    expect(screen.getByText("API position 815")).toBeDefined();
  });

  it("starts both versions with the canvas topology, traffic and routing", async () => {
    const input = demo();
    const requests = vi.fn(() => Promise.resolve(Response.json(report)));
    vi.stubGlobal("fetch", requests);
    render(<ReplayLab topology={input.a.topology} workload={input.workload} />);
    click("Compare A/B");
    await screen.findByText("Full run");
    const both = vi.mocked(fetch).mock.calls.map(([,init]) =>
      JSON.parse(typeof init?.body === "string" ? init.body : "") as { topology: unknown; workload: unknown; experiment: { policy: { balance: string } } });
    expect(both).toHaveLength(2);
    expect(both[0]).toEqual(both[1]);
    expect(both[0]?.topology).toEqual(input.a.topology);
    expect(both[0]?.workload).toEqual(input.workload);
    expect(both[0]?.experiment.policy.balance).toBe("");
    expect(screen.getByText(/A and B match/)).toBeDefined();
  });

  it("keeps edited policies when switching to examples and back", { timeout: 20_000 }, async () => {
    await open();
    click("Architecture B");
    change("DB shards", "6");
    change("Scenario", "slow");
    expect(screen.getByText("1 difference between A and B")).toBeDefined();
    click("Examples");
    await screen.findByText("Full run");
    expect(screen.getByLabelText("DB shards")).toHaveProperty("value", "3");
    click("My design");
    expect(screen.getByLabelText("DB shards")).toHaveProperty("value", "6");
  });

  it("preserves edits until both variants are explicitly replaced", { timeout: 20_000 }, async () => {
    const input = demo();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(report))));
    const { rerender } = render(<ReplayLab topology={input.a.topology} workload={input.workload} />);
    click("Compare A/B");
    await screen.findByText("Full run");
    click("Architecture B");
    change("DB shards", "6");
    click("Design");
    rerender(<ReplayLab topology={input.a.topology} workload={{ ...input.workload, seed: 823 }} />);
    click("Compare A/B");
    expect(screen.getByLabelText("Seed")).toHaveProperty("value", "42");
    expect(screen.getByLabelText("DB shards")).toHaveProperty("value", "6");
    click("Replace both from canvas");
    await waitFor(() => { expect(screen.queryByText(/previous run/)).toBeNull(); });
    expect(screen.getByLabelText("Seed")).toHaveProperty("value", "823");
    expect(screen.getByText(/A and B match/)).toBeDefined();
  });

  it("shows examples for an incomplete drawing and starts fresh when it becomes runnable", async () => {
    const input = demo();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json(report))));
    const { rerender } = render(<ReplayLab topology={{ nodes: [], edges: [] }} workload={input.workload} />);
    click("Compare A/B");
    await screen.findByText("Full run");
    expect(screen.getByRole("button", { name: "My design" })).toHaveProperty("disabled", true);
    click("Design");
    rerender(<ReplayLab topology={input.a.topology} workload={input.workload} />);
    click("Compare A/B");
    await screen.findByText("Full run");
    expect(screen.getByText(/A and B match/)).toBeDefined();
  });

  it("reports changes relative to A and keeps an undefined percentage distinct from zero", () => {
    const b = { ...report, total: { ...total, p99: 11, rate: 1.2, completed: 30 }, shed: 1 };
    render(<ReplayCharts pair={demo()} a={report} b={b} />);
    for (const value of ["-50%", "+20%", "+50%", "From zero"]) expect(screen.getByText(value)).toBeDefined();
    expect(screen.getAllByText("0%").length).toBeGreaterThan(0);
  });
});

it("identifies a broken B policy in capacity planning without blocking A", async () => {
  await open();
  click("Architecture B");
  change("DB shards", "0");
  expect(screen.getByText("Find Breaking Point")).toHaveProperty("disabled", false);
  change("Variant", "B");
  expect(screen.getByText("Find Breaking Point")).toHaveProperty("disabled", true);
  expect(screen.getAllByText(/Architecture B needs 1–16/)).toHaveLength(2);
  expect(screen.queryByText(/Architecture A needs 1–16/)).toBeNull();
});
