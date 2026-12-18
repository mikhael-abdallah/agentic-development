import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { demo, type Report, type Trace } from "./replay";
import { Waterfall } from "./Waterfall";

function sample(request: number, elapsedMs: number) {
  const trace: Trace = {
    request, operation: "resolve", elapsedMs, winner: 1, outcome: "completed",
    truncated: false, spans: [
      { attempt: 1, component: "api", phase: "queue", offsetMs: 0, durationMs: elapsedMs, open: false },
      { attempt: 2, component: "db", phase: "service", offsetMs: 1, durationMs: 28, open: true },
    ],
  };
  return { p99Request: request, frames: [{ arrivals: 4 }], trace } as Report;
}

afterEach(() => { vi.unstubAllGlobals(); });

it("uses the full-window p99 ordinal for both architectures, and shows unfinished parallel work", async () => {
  const a = sample(9, 18);
  const b = sample(12, 11);
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json(a))
    .mockResolvedValueOnce(Response.json(sample(9, 11)));
  vi.stubGlobal("fetch", request);
  render(<Waterfall pair={demo()} a={a} b={b} />);
  fireEvent.click(screen.getByText("Trace p99 A"));
  await screen.findByText(/Request 9 · shared scale 0–29 ms/);
  expect(screen.getAllByText(/unfinished/)).toHaveLength(2);
  expect(screen.getByText(/B · resolve · completed · 11 ms/)).toBeDefined();
  expect(request).toHaveBeenCalledTimes(2);
  for (const args of request.mock.calls) expect(args[1]).toHaveProperty("body", expect.stringContaining('"traceRequest":9'));
});

it("clears old traces, refuses a missing ordinal and marks truncated captures", async () => {
  const a = sample(8, 31);
  const b = sample(9, 10);
  const report = { ...b, trace: { ...b.trace, truncated: true, spans: [] } };
  const request = vi.fn().mockImplementation(() => Promise.resolve(Response.json(report)));
  vi.stubGlobal("fetch", request);
  const view = render(<Waterfall pair={demo()} a={a} b={b} />);
  fireEvent.click(screen.getByText("Trace p99 B"));
  expect(await screen.findAllByText(/Trace truncated/)).toHaveLength(2);
  fireEvent.change(screen.getByLabelText("Arrival number"), { target: { value: "73" } });
  fireEvent.click(screen.getByText("Trace request"));
  await screen.findByText(/not found/);
  expect(screen.queryByText(/Trace truncated/)).toBeNull();
  view.rerender(<Waterfall pair={demo()} a={a} b={b} />);
  expect(screen.queryByText(/not found/)).toBeNull();
  expect(screen.getByText("Trace request")).toHaveProperty("disabled", true);
});
