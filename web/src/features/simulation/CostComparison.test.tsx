import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { CostComparison } from "./CostComparison";
import { fifo, egress } from "./aws";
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
  expect(screen.getByText("$1.59")).toBeDefined();
  expect(screen.getByText("$4.77")).toBeDefined();
  fireEvent.click(screen.getByText("Reset AWS rates"));
  expect(field).toHaveProperty("value", "730");
});

it("distinguishes custom rates from the RDS reference and shows the tier resources", () => {
  const pair = demo();
  pair.a.largeDatabase = true;
  render(<CostComparison pair={pair} a={observed} b={observed} />);
  expect(screen.getByText("db.m6g.xlarge")).toBeDefined();
  expect(screen.getByText("$0.318")).toBeDefined();
  expect(screen.getByText("4 / 16")).toBeDefined();
  fireEvent.change(screen.getByLabelText("DB instance / h"), { target: { value: "0.2" } });
  expect(screen.getByText(/Custom DB rates in use/)).toBeDefined();
  expect(screen.getByText("$0.40")).toBeDefined();
});

it("projects accepted sends, deliveries and successful deletes across queues with one allowance", () => {
  const queue = { accepted: 90, rejected: 10, processed: 60, failed: 5, waiting: 20, inFlight: 5, peak: 20 };
  const report = { ...observed, queueArrivals: 200, queues: { first: queue, second: queue } };
  const rates = { ...exampleRates, volume: 2 };
  const arm = demo().a;
  const result = estimate(arm, report, rates);
  if (!result.sqs || result.total === undefined) throw new Error("Missing projection");
  expect(result.sqs.sends).toBeCloseTo(1.8);
  expect(result.sqs.receives).toBeCloseTo(1.4);
  expect(result.sqs.deletes).toBeCloseTo(1.2);
  expect(result.sqs.fee).toBeCloseTo(1.7);
  expect(result.total).toBeCloseTo((estimate(arm, observed, rates).total ?? 0) + 1.7);
  expect(result.perMillion).toBeCloseTo(result.total / 1.8);
  expect(estimate(arm, report, { ...rates, volume: 0 }).sqs?.fee).toBe(0);
});

it("uses AWS tiers without resetting the allowance for each band", () => {
  expect(fifo(1)).toBe(0);
  expect(fifo(3)).toBe(1);
  expect(fifo(200010)).toBeCloseTo(99999 * 0.5 + 100000 * 0.4 + 10 * 0.35);
  expect(egress(153610, 0.09)).toBeCloseTo(10240 * 0.09 + 40960 * 0.085 + 102400 * 0.07 + 10 * 0.05);
  expect(egress(153610, 0.1)).toBeCloseTo(15361);
});

it("shows the SQS price and recomputes it when monthly demand changes", () => {
  const queue = { accepted: 10, processed: 10, failed: 0, rejected: 0, waiting: 0, inFlight: 0, peak: 1 };
  const report = { ...observed, queueArrivals: 10, queues: { jobs: queue } };
  render(<CostComparison pair={demo()} a={observed} b={report} />);
  expect(screen.getByText("$149.50")).toBeDefined();
  fireEvent.change(screen.getByLabelText("Million requests / month"), {target: {value:"1"}});
  expect(screen.getByText("$1.00")).toBeDefined();
  fireEvent.change(screen.getByLabelText("Service instance / h"), {target: {value:"0.2"}});
  expect(screen.getByText(/Custom rates in use/)).toBeDefined();
});

it("withholds the queue bill and total without a matching denominator unless demand is zero", () => {
  const jobs = { accepted: 0, processed: 0, failed: 0, rejected: 0, waiting: 0, inFlight: 0, peak: 0 };
  const empty = { ...observed, queues: { jobs }, total: { ...observed.total, arrivals: 0, completed: 0, failed: 0 } };
  const pair = demo();
  const unavailable = estimate(pair.b, { ...empty, queueArrivals: 0 }, exampleRates);
  expect(unavailable.sqs).toBeUndefined();
  expect(unavailable.total).toBeUndefined();
  expect(unavailable.perMillion).toBeUndefined();
  render(<CostComparison pair={pair} a={observed} b={empty} />);
  expect(screen.getAllByText("No sample")).toHaveLength(1);
  fireEvent.change(screen.getByLabelText("Million requests / month"), {target: {value:"0"}});
  expect(screen.queryByText("No sample")).toBeNull();
  expect(estimate(pair.b, empty, { ...exampleRates, volume: 0 }).sqs?.fee).toBe(0);
});
