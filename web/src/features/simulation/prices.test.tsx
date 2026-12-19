import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { exampleRates } from "./cost";
import { CostComparison } from "./CostComparison";
import { demo, type Report } from "./replay";
import { readExperiment, writeExperiment } from "./experiment";
import { PriceContext, remember, validRates } from "./prices";

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
const trial = { total:{ rate:9, p99:100, failed:1, completed:9 } } as Report;

it("serializes a strict USD price card without changing legacy imports", () => {
  const pair = demo();
  expect(readExperiment(writeExperiment(pair, "")).pair.prices).toBeUndefined();
  pair.prices = { ...exampleRates, volume: 11.11 };
  const raw = writeExperiment(pair, "release");
  expect(readExperiment(raw).pair.prices).toEqual(pair.prices);
  expect(() => readExperiment(raw.replace('"USD"','"EUR"'))).toThrow(/Invalid/);
  expect(() => readExperiment(raw.replace('"version":1','"version":3'))).toThrow(/Invalid/);
  expect(validRates([])).toBe(false);
  expect(validRates({})).toBe(false);
  expect(validRates({ ...exampleRates, hours: 0 })).toBe(false);
  expect(validRates({ ...exampleRates, cache: "1" })).toBe(false);
  pair.prices.volume = Number.NaN;
  expect(() => writeExperiment(pair, "")).toThrow(/monthly/);
});

it("stores a price book only when requested and restores it on a new mount", () => {
  const panel = <CostComparison pair={demo()} a={trial} b={trial}/>;
  const { unmount } = render(panel);
  fireEvent.change(screen.getByLabelText("Hours / month"), {target:{ value:"20" }});
  expect(localStorage).toHaveLength(0);
  fireEvent.click(screen.getByText("Use as browser default"));
  expect(screen.getByText(/Saved for the next visit/)).toBeDefined();
  unmount();
  render(panel);
  expect(screen.getByLabelText("Hours / month")).toHaveProperty("value","20");
});

it("preserves the example when browser storage is unavailable", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("disabled"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("disabled"); });
  expect(remember(exampleRates)).toMatch(/unavailable/);
  render(<CostComparison pair={demo()} a={trial} b={trial}/>);
  expect(screen.getByLabelText("Hours / month")).toHaveProperty("value","730");
});

it("only confirms a save for the price card that was saved", () => {
  const panel = (hours: number) => <PriceContext.Provider value={{ rates:{...exampleRates,hours},change:vi.fn() }}>
    <CostComparison pair={demo()} a={trial} b={trial}/>
  </PriceContext.Provider>;
  const { rerender } = render(panel(400));
  fireEvent.click(screen.getByText("Use as browser default"));
  expect(screen.getByText(/Saved for the next visit/)).toBeDefined();
  rerender(panel(200));
  expect(screen.queryByText(/Saved for the next visit/)).toBeNull();
  expect(screen.getByLabelText("Hours / month")).toHaveProperty("value","200");
});

it("keeps legacy $0.09 transfer flat until AWS volume tiers are enabled", () => {
  const pair = demo();
  pair.prices = { ...exampleRates, outbound: 20480, transfer: 0.09 };
  delete pair.prices.tiered;
  const saved = readExperiment(writeExperiment(pair, "old")).pair.prices;
  if (!saved) throw new Error("missing price book");
  expect(validRates({ ...saved, tiered: 1 })).toBe(false);
  remember(saved);
  render(<CostComparison pair={pair} a={trial} b={trial}/>);
  expect(screen.getAllByText("$1,843.20")).toHaveLength(2);
  fireEvent.click(screen.getByLabelText("Apply AWS egress volume tiers"));
  expect(screen.getAllByText("$1,792.00")).toHaveLength(2);
});
