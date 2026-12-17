import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReplayLab } from "./ReplayLab";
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
  fireEvent.click(screen.getByRole("button", { name }));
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

afterEach(() => { vi.unstubAllGlobals(); });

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

  it("keeps two frozen designs and offers one shared workload to both", async () => {
    const posts = await open();
    expect(posts).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole("slider")).toHaveLength(6);
    const cursor = screen.getByRole("slider", { name: "Inspect Throughput" });
    fireEvent.change(cursor, { target: { value: "1" } });
    expect(screen.getByText("20 s")).toBeDefined();
    fireEvent.change(cursor, { target: { value: "0" } });
    expect(screen.getAllByText("—")).toHaveLength(6);
    fireEvent.pointerLeave(cursor);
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

  it("validates fault timing and changes targets in both snapshots", async () => {
    await open();
    change("Start (%)", "70");
    expect(screen.getByRole("alert").textContent).toMatch(/after/);
    change("End (%)", "85");
    change("Base req/s", "142");
    change("Time (ms)", "7300");
    change("Seed", "91");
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
    click("Reset example");
    click("Run comparison");
    await waitFor(() => { expect(screen.queryByText(/previous run/)).toBeNull(); });
    expect(screen.getByRole("heading", { name: "Steady traffic" })).toBeDefined();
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
