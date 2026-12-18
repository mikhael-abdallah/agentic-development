import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { layoutOf } from "@/lib/design";
import { demo, incidents } from "./replay";
import { ReplayLab } from "./ReplayLab";
import { Transfer } from "./Transfer";
import { drawing } from "./drawing";
import { fromLink, readExperiment, shareURL, writeExperiment } from "./experiment";

const revision = "c".repeat(40);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

function setup() {
  const requests = vi.fn(() => Promise.resolve(new Response(revision)));
  vi.stubGlobal("fetch", requests);
  return requests;
}

afterEach(() => {
  history.replaceState(null, "", "/");
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("round trips the complete workload, incident, positions and ordered edges for every preset", () => {
  for (const scenario of incidents) {
    const pair = demo(scenario);
    pair.a.positions = layoutOf(pair.a.topology);
    pair.a.positions.set("api", { x: -594.2, y: 9 });
    pair.b.label = "Solução 東京 🌍";
    const raw = writeExperiment(pair, revision);
    history.replaceState(null, "", shareURL(raw));
    const loaded = fromLink();
    expect(loaded?.revision).toBe(revision);
    expect(loaded?.pair).toEqual({ ...pair, customTopology: true,
      b: { ...pair.b, positions: layoutOf(pair.b.topology) } });
    expect(writeExperiment(readExperiment(raw).pair, revision)).toBe(raw);
  }
});

it("rejects corrupt, oversized and incompatible content before preview", () => {
  const raw = writeExperiment(demo(), revision);
  expect(() => readExperiment(raw.replace('"format":1', '"format":3'))).toThrow(/format/);
  expect(() => readExperiment(raw.replace('"surge"', '"none2"'))).toThrow(/scenario/);
  expect(() => readExperiment(raw.replace('"rateRps":240', '"rateRps":1e500'))).toThrow();
  expect(() => readExperiment(raw.replace('"x":', '"bad":'))).toThrow();
  expect(() => shareURL(raw.repeat(20))).toThrow(/JSON/);
  expect(() => readExperiment(" ".repeat(525000))).toThrow(/KiB/);
  history.replaceState(null, "", "#compare=" + "x".repeat(18000));
  expect(() => fromLink()).toThrow(/long/);
  const pair = demo(incidents[1]);
  pair.a.target = "client";
  expect(() => writeExperiment(pair, revision)).toThrow(/target/);
  pair.a.target = "api";
  pair.b.positions = new Map();
  expect(() => writeExperiment(pair, revision)).toThrow(/positions/);
  delete pair.b.positions;
  pair.b.topology.edges.push({ from: "bad", to: "db" });
  expect(() => writeExperiment(pair, revision)).toThrow(/endpoint/);
});

it("previews a shared comparison without posting traffic and isolates fork edits", async () => {
  const pair = demo();
  history.replaceState(null, "", shareURL(writeExperiment(pair, "older")));
  const requests = setup();
  render(<ReplayLab topology={pair.a.topology} workload={pair.workload} />);
  await screen.findByText(/revision differs/);
  click("Open as fork");
  expect(screen.getByRole("button", { name: "Fork" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.change(screen.getByLabelText("Seed"), { target: { value: "999" } });
  click("Design");
  click("Compare A/B");
  expect(screen.getByDisplayValue("999")).toBeDefined();
  expect(requests.mock.calls).toEqual([["/revision.txt", { cache: "no-store" }]]);
  expect(fromLink()?.pair.workload.seed).toBe(42);
});

it("defers shared links until the variant editor releases the hidden controls", async () => {
  setup();
  const props = { pair: demo(), fork: vi.fn(), visible: false };
  const { rerender } = render(<Transfer {...props} editing />);
  history.replaceState(null, "", shareURL(writeExperiment(props.pair, revision)));
  fireEvent(window, new HashChangeEvent("hashchange"));
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(<Transfer {...props} />);
  await screen.findByText("Open as fork");
  click("Close");
  rerender(<Transfer {...props} editing />);
  rerender(<Transfer {...props} />);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows a recoverable error for a broken link", async () => {
  setup();
  history.replaceState(null, "", "#compare=%");
  render(<Transfer pair={demo()} visible={false} fork={vi.fn()} />);
  await screen.findByText(/incomplete/);
  click("Close");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps named browser copies independent, copies a link and exports JSON and SVG", async () => {
  setup();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  const create = vi.fn().mockReturnValue("blob:local");
  Object.defineProperty(URL, "createObjectURL", { value: create, configurable: true });
  Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
  const fork = vi.fn();
  render(<Transfer visible pair={demo()} fork={fork} />);
  click("Share / import");
  click("Copy link");
  await screen.findByText("Link copied.");
  expect(writeText).toHaveBeenCalledOnce();
  click("SVG A");
  click("SVG B");
  click("Export JSON");
  expect(download).toHaveBeenCalledTimes(3);
  const name = screen.getByLabelText("Experiment name");
  fireEvent.change(name, { target: { value: "baseline" } });
  click("Save a copy");
  fireEvent.change(name, { target: { value: "baseline" } });
  click("Save a copy");
  expect(screen.getByText(/keep both copies/)).toBeDefined();
  click("baseline");
  click("Open as fork");
  expect(fork).toHaveBeenCalledOnce();
  click("Share / import");
  click("Delete saved copy");
  expect(localStorage).toHaveLength(0);
});

it("offers JSON import with a preview and rejects an oversized file before reading it", async () => {
  setup();
  const fork = vi.fn();
  render(<Transfer visible pair={demo()} fork={fork} />);
  click("Share / import");
  const file = screen.getByLabelText("Import JSON");
  const text = vi.fn().mockResolvedValue(writeExperiment(demo(), revision));
  fireEvent.change(file, { target: { files: [{ size: 600000, text }] } });
  expect(text).not.toHaveBeenCalled();
  fireEvent.change(file, { target: { files: [{ size: 800, text }] } });
  await waitFor(() => { expect(screen.getByText("Open as fork")).toBeDefined(); });
  expect(fork).not.toHaveBeenCalled();
  click("Open as fork");
  expect(fork).toHaveBeenCalledOnce();
});

it("keeps SVG labels as inert text and includes every connection", () => {
  const arm = demo().a;
  const label = '<script>alert("test")</script>';
  arm.topology.nodes = arm.topology.nodes.map(n => ({ ...n, label }));
  const xml = new DOMParser().parseFromString(drawing(arm), "image/svg+xml");
  expect(xml.querySelector("script,parsererror")).toBeNull();
  expect(xml.querySelector("text")?.textContent).toBe(label);
  expect(xml.querySelectorAll("line,path")).toHaveLength(arm.topology.edges.length);
});

it("routes a direct service-to-database edge around an intervening cache", () => {
  const pair = demo();
  const edge = { from: "api", to: "db" };
  pair.a.topology.edges.push(edge);
  const xml = new DOMParser().parseFromString(drawing(pair.a), "image/svg+xml");
  expect(xml.querySelector("path")?.getAttribute("d")).toContain("V");
  pair.a.topology.edges.push(edge);
  expect(() => writeExperiment(pair, revision)).toThrow(/already/);
  pair.a.topology.edges.pop();
  pair.a.topology.edges.push({ from: "api", to: "api" });
  expect(() => writeExperiment(pair, revision)).toThrow(/itself/);
});

it("normalizes cleared time fields only when the scenario ignores them", () => {
  const steady = demo(incidents[6]);
  steady.start = Number.NaN;
  steady.end = Number.NaN;
  expect(readExperiment(writeExperiment(steady, revision)).pair).toMatchObject({ start: 0, end: 100 });
  const expiry = demo(incidents[2]);
  expiry.end = Number.NaN;
  expect(readExperiment(writeExperiment(expiry, revision)).pair).toMatchObject({ start: 25, end: 100 });
  expect(() => writeExperiment({ ...demo(), end: Number.NaN }, revision)).toThrow();
});

it("applies the replay replica ceiling to portable designs", () => {
  const pair = demo();
  const database = pair.a.topology.nodes.find(n => n.database)?.database;
  if (!database) throw new Error("Expected example database");
  database.replicas = 32;
  expect(() => writeExperiment(pair, revision)).not.toThrow();
  database.replicas++;
  expect(() => writeExperiment(pair, revision)).toThrow(/Invalid experiment/);
});

it("checks surge-adjusted budgets and schema references before offering a fork", () => {
  const pair = demo();
  pair.workload.rateRps = 4000;
  expect(() => writeExperiment(pair, revision)).toThrow(/200,000/);
  pair.workload.warmupFraction = 0.8;
  expect(() => writeExperiment(pair, revision)).not.toThrow();
  const db = pair.b.topology.nodes.find(n => n.database)?.database;
  const service = pair.a.topology.nodes.find(n => n.service)?.service;
  if (!db || !service) throw new Error("Example missing components");
  db.scanPerMillionRowsMs = 1;
  db.tables = [{ name: "t", rows: 4, columns: [{ name: "id", indexed: true }] }];
  db.queries = [{ operation: "read", by: "wrong", table: "t", rowsMatched: 3 }];
  expect(() => writeExperiment(pair, revision)).toThrow(/column/);
  db.queries = [{ operation: "read", by: "id", table: "t", rowsMatched: 3 }];
  expect(() => writeExperiment(pair, revision)).not.toThrow();
  service.endpoints = ["read a", "read b"].map(name => ({ operation: "read", name, meanServiceMs: 1 }));
  expect(() => writeExperiment(pair, revision)).toThrow(/Duplicate/);
});

it("rejects timings that overflow the engine clock including computed scans", () => {
  const pair = demo();
  const db = pair.b.topology.nodes.find(n => n.database)?.database;
  const service = pair.a.topology.nodes.find(n => n.service)?.service;
  if (!db || !service) throw new Error("Example missing components");
  service.meanServiceMs = 2 ** 63 / 1e6;
  expect(() => writeExperiment(pair, revision)).toThrow(/Invalid experiment/);
  service.meanServiceMs = 7;
  db.scanPerMillionRowsMs = 5e12;
  const key = { name: "id", indexed: false };
  db.tables = [{ name: "t", rows: 2000000, columns: [key] }];
  db.queries = [{ operation: "read", by: "id", table: "t", rowsMatched: 1 }];
  expect(() => writeExperiment(pair, revision)).toThrow(/Scan exceeds/);
  key.indexed = true;
  expect(() => writeExperiment(pair, revision)).not.toThrow();
});

it("shows the destination of each call including a bypass", () => {
  const arm = demo().a;
  arm.positions = new Map([["api", { x: 0, y: 0 }], ["worker", { x: 500, y: 0 }]]);
  const tip = () => new DOMParser().parseFromString(drawing(arm), "image/svg+xml")
    .querySelector("polygon")?.getAttribute("points")?.split(" ").slice(0, 2);
  arm.topology = { ...arm.topology, edges: [{ from: "api", to: "worker" }] };
  expect(tip()).toEqual(["500", "36"]);
  arm.topology = { ...arm.topology, edges: [{ from: "worker", to: "api" }] };
  expect(tip()).toEqual(["180", "36"]);
  arm.positions.set("cache", { x: 240, y: 0 });
  expect(tip()).toEqual(["90", "0"]);
  arm.positions.set("worker", { x: 0, y: 400 });
  arm.positions.set("cache", { x: 0, y: 200 });
  expect(tip()).toEqual(["0", "36"]);
  arm.positions.set("worker", { x: 0, y: 0 });
  expect(tip()).toBeUndefined();
});

it("keeps vertical bypasses in distinct lanes inside the exported viewBox", () => {
  const arm = demo().a;
  const nodes = ["api", "worker", "cache", "db"];
  arm.positions = new Map(nodes.map((key, i) => [key, { x: -80, y: i * 200 }]));
  arm.topology = { ...arm.topology, edges: [
    { from: "api", to: "cache" }, { from: "worker", to: "db" }, { from: "api", to: "db" },
  ] };
  const xml = new DOMParser().parseFromString(drawing(arm), "image/svg+xml");
  const lanes = Array.from(xml.querySelectorAll("path"), path => Number(path.getAttribute("d")?.split(" ")[4]));
  expect(new Set(lanes).size).toBe(3);
  const minimum = Number(xml.documentElement.getAttribute("viewBox")?.split(" ")[0]);
  expect(Math.min(...lanes)).toBeGreaterThan(minimum);
});
