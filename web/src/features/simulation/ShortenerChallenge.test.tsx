import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ShortenerChallenge } from "./ShortenerChallenge";
import { fromLink } from "./experiment";
import { demo } from "./replay";

const burst = { name: "Burst", p99: 450, loss: 2, maxLoss: 0, rate: 210, minRate: 310,
  arrivals: 200, failed: 2, pending: 2, issues: ["p99", "throughput", "loss"] };
const failed = { monthly: 620, budget: 600, passed: false, cases: [burst] };
const click = (label: string) => fireEvent.click(screen.getByText(label));
const workers = (value: string) => fireEvent.change(screen.getByLabelText("API workers"), {target:{value}});
async function open() {
  render(<ShortenerChallenge />);
  click("Challenge · URL shortener");
  return await screen.findByText("Practice");
}
afterEach(() => { vi.unstubAllGlobals(); history.replaceState(null, "", "/"); });

it("sends only sizing decisions, reports missed goals and clears stale grades",async () => {
  const calls = vi.fn().mockResolvedValueOnce(Response.json(failed));
  vi.stubGlobal("fetch",calls);
  const practice = await open();
  workers("");
  expect(practice).toHaveProperty("disabled", true);
  workers("12");
  click("Submit solution");
  await screen.findByText("Submission · Try again");
  expect(calls.mock.calls[0]?.[1]).toMatchObject({body: JSON.stringify({challenge:{
    version:1, workers:12, replicas:1, slots:2, practice:false,
  }})});
  expect(screen.getByText("p99, throughput, loss")).toBeDefined();
  expect(screen.getByText(/Over budget/)).toBeDefined();
  workers("9");
  expect(screen.queryByText(/Try again/)).toBeNull();
});

it("creates a separate editable starter comparison for the first practice workload", async () => {
  const p = demo();
  const preset = { id:"url-shortener", topology:p.a.topology, workload:p.workload };
  const calls = vi.fn().mockResolvedValueOnce(Response.json({ ...failed, passed:true, monthly:400,
    cases:[{ ...burst, issues:[] }] })).mockResolvedValueOnce(Response.json([preset]));
  vi.stubGlobal("fetch",calls);
  await open();
  workers("7");
  click("Practice");
  await screen.findByText("Practice · Passed");
  click("Create A/B link");
  const link = await screen.findByRole<HTMLAnchorElement>("link");
  history.replaceState(null,"",link.href);
  const result = fromLink()?.pair;
  expect(result?.workload.rateRps).toBe(520);
  expect(result?.b.topology.nodes.find(n => n.service)?.service?.instances).toBe(7);
  expect(result?.a.topology).toEqual(p.a.topology);
});

it("keeps grading available after a network error", async () => {
  vi.stubGlobal("fetch",vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json(failed)).mockResolvedValueOnce(Response.json([])));
  await open();
  click("Practice");
  await screen.findByText(/could not be reached/);
  click("Submit solution");
  await screen.findByText("Submission · Try again");
  click("Create A/B link");
  await screen.findByText(/preset unavailable/);
  expect(screen.getByText("4 / 200")).toBeDefined();
});
