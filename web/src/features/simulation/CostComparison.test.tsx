import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { CostComparison } from "./CostComparison";
import { estimate, exampleRates } from "./cost";
import { demo, type Report } from "./replay";

const observed = { total: { completed: 90, failed: 10, rate: 9, p99: 22 } } as Report;
it("bills each physical pool once and projects costs using explicit demand", () => {
  const arm = demo().a;
  arm.policy = { ...arm.policy, shards: 3 };
  const db = arm.topology.nodes.find(n => n.database)?.database;
  if (!db) throw new Error("No database in example");
  db.replicas = 2;
  const rates = { ...exampleRates, hours: 10, service: 1, database: 2, balancer: 4, cache: 3, storage: 0.5,
    gbStored: 10, volume: 2, requests: 1, outbound: 50, transfer: 0.1 };
  const cost = estimate(arm, observed, rates);
  expect(cost).toMatchObject({ workers: 7, databases: 9, caches: 1, balancers: 1,
    compute: 320, storage: 45, traffic: 7, total: 372, success: 0.9 });
  expect(cost.perMillion).toBeCloseTo(372 / 1.8);
  expect(estimate(arm, observed, { ...rates, volume: 0 }).perMillion).toBeUndefined();
});

it("edits a common price list, handles missing outcomes and resets invalid prices", () => {
  const empty = { total: { completed: 0, failed: 0, rate: 0, p99: 0 } } as Report;
  render(<CostComparison pair={demo()} a={observed} b={empty} />);
  expect(screen.getByText("90%")).toBeDefined();
  expect(screen.getAllByText("—")).toHaveLength(3);
  const field = screen.getByLabelText("Hours / month");
  fireEvent.change(field, { target: { value: "" } });
  expect(screen.getByRole("alert")).toBeDefined();
  fireEvent.change(field, { target: { value: "10" } });
  expect(screen.getByText("$4.85")).toBeDefined();
  expect(screen.getByText("$7.25")).toBeDefined();
  fireEvent.click(screen.getByText("Reset example rates"));
  expect(field).toHaveProperty("value", "730");
});
