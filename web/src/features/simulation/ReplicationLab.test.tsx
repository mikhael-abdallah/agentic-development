import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReplicationLab } from "./ReplicationLab";
import { demo } from "./replay";

const outcome = { ack: 0, stale: 2, unavailable: 0, lost: true, events: [
  { at: 0, label: "Alice writes", term: 1, leader: 1, values: [1,0,0] },
  { at: 30, label: "Partition", term: 1, leader: 0, values: [1,0,0] },
] };
const click = (name: string) => fireEvent.click(screen.getByText(name));
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target:{value} });
async function open() {
  render(<ReplicationLab pair={demo()} />);
  click("Replication & consistency");
  return await screen.findByText("Compare consistency");
}
afterEach(() => { vi.unstubAllGlobals(); });

it("isolates the protocol trial and displays the two timelines", async () => {
  const calls = vi.fn().mockResolvedValueOnce(Response.json(outcome))
    .mockResolvedValueOnce(Response.json({ ...outcome, ack: -1, lost: false }));
  vi.stubGlobal("fetch", calls);
  await open();
  click("Three-copy partition");
  click("Compare consistency");
  await screen.findByText("Acknowledged write lost");
  expect(screen.getByText("Design B · Write aborted")).toBeDefined();
  expect(screen.getAllByText("Alice writes")).toHaveLength(2);
  expect(calls).toHaveBeenCalledTimes(2);
  expect(calls.mock.calls[1]?.[1]).toMatchObject({body: expect.stringContaining('"write":2') as string});
  change("Lag per follower","10");
  expect(screen.queryByText("Acknowledged write lost")).toBeNull();
  click("Reset from designs");
  expect(screen.getByLabelText<HTMLInputElement>("A · Copies").value).toBe("1");
});

it("checks the read and write thresholds and time bounds before dispatch", async () => {
  const run = await open();
  change("A · Write quorum","3");
  expect(run.hasAttribute("disabled")).toBe(true);
  change("A · Copies","4");
  change("B · Copies","2");
  change("B · Read quorum","2");
  change("Leader fault","crash");
  click("A · Read your writes");
  expect(run.hasAttribute("disabled")).toBe(false);
  change("Reconnect at","20");
  expect(run.hasAttribute("disabled")).toBe(true);
  change("Reconnect at","");
  change("A · Copies","");
  expect(screen.getAllByRole("alert")).toHaveLength(2);
});

it("surfaces an engine failure and cancels both sides on edit", async () => {
  const signals: AbortSignal[] = [];
  const calls = vi.fn((_url: string, init: RequestInit) => {
    if (init.signal) signals.push(init.signal);
    return Promise.resolve(Response.json({error:"Invalid policy"}, {status:400}));
  });
  vi.stubGlobal("fetch", calls);
  await open();
  click("Compare consistency");
  await screen.findByText("Invalid policy");
  click("Compare consistency");
  change("Isolate at","80");
  await waitFor(() => { expect(signals.at(-1)?.aborted).toBe(true); });
  expect(screen.queryByText("Invalid policy")).toBeNull();
});
