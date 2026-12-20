import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NODE_KINDS } from "@/lib/topology";
import { kindLabel } from "@/lib/describe";
import { Learn, Lesson } from "./Learn";
import { ReplayLab } from "./ReplayLab";
import { lessonPair, studies, topics } from "./lessons";
import { demo, steady } from "./replay";
import { reference } from "./reference";
import { readExperiment, writeExperiment } from "./experiment";
import { learnMetadata } from "./learnMetadata";
import { changes, serviceChoices, samples, trafficPair } from "./traffic";
import { StudyContext } from "./StudyContext";
import { PriceContext } from "./prices";
import { exampleRates } from "./cost";

const router = vi.hoisted(() => ({ push: vi.fn(), pathname: "/" }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => router.pathname,
}));

afterEach(() => {
  router.pathname = "/";
  vi.unstubAllGlobals();
});

it("connects every component to an available study", () => {
  render(<Learn />);
  for (const kind of NODE_KINDS) {
    const name = kindLabel(kind);
    const button = screen.getByRole("button", { name });
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { name })).toBeDefined();
    const href = screen.getByRole("link", { name: /case study →/ }).getAttribute("href");
    expect(topics.map(t => "/learn/" + t + "/")).toContain(href?.replace(/\/?$/, "/"));
  }
  expect(learnMetadata().alternates?.canonical).toBe("https://simulator.mikhaelabdallah.com.br/learn/");
});

it.each(topics)("publishes both reproducible conditions for %s", topic => {
  const study = studies(topic);
  expect(learnMetadata(topic).alternates?.canonical).toBe("https://simulator.mikhaelabdallah.com.br/learn/" + topic + "/");
  render(<Lesson topic={topic} />);
  for (const [index, name] of study.conditions.entries()) {
    fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.getByText(study.observations.at(index) ?? "")).toBeDefined();
    const pair = lessonPair(topic, index === 1);
    const { pair: copy } = readExperiment(writeExperiment(pair, "test"));
    expect(copy.workload).toEqual(pair.workload);
    expect(copy.a.label).toBe("Baseline · " + study.category);
    expect(copy.b.label).toBe("Alternative · " + study.category);
    expect(copy.a).not.toEqual({ ...copy.b, label: copy.a.label });
    const saved = reference(topic).at(index);
    expect(saved?.a.curve).toHaveLength(40);
    expect(saved?.b.curve).toHaveLength(40);
  }
});

it("keeps retry edits out of the default policy and other lessons", () => {
  lessonPair("retries", false);
  expect(demo(steady).a.policy.retry).toBe("");
  expect(lessonPair("scaling", false).a.policy.retry).toBe("");
});

it("runs the chosen lesson in a separate editable source and preserves My design", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn((_path: string, init: RequestInit) => {
    if (typeof init.body === "string") calls.push(init.body);
    return Promise.resolve(Response.json({ frames: [] }));
  }));
  const own = demo();
  const props = { topology: own.a.topology, workload: { ...own.workload, seed: 52 } };
  const { rerender } = render(<ReplayLab {...props} />);
  const click = (name: string) => { fireEvent.click(screen.getByRole("button", { name })); };
  click("Compare A/B");
  fireEvent.change(screen.getByLabelText("Seed"), { target: { value: "99" } });
  router.pathname = "/learn/hedged-reads/";
  rerender(<ReplayLab {...props} lessons={<Lesson topic="hedged-reads" />} />);
  expect(screen.getByRole("link", { name: "Learn" }).getAttribute("aria-current")).toBe("page");
  click("600 req/s");
  click("Run in Compare A/B →");
  expect(router.push).toHaveBeenCalledWith("/");
  await waitFor(() => { expect(calls).toHaveLength(4); });
  expect(calls.at(-2)).toContain('"hedgeMs":0');
  expect(calls.at(-1)).toContain('"hedgeMs":35');
  expect(calls.at(-1)).toContain('"rateRps":600');
  router.pathname = "/";
  rerender(<ReplayLab {...props} />);
  expect(screen.getByRole("button", { name:"Study" }).getAttribute("aria-pressed")).toBe("true");
  click("My design");
  expect(screen.getByDisplayValue("99")).toBeDefined();
  click("Study");
  expect(screen.getByDisplayValue("600")).toBeDefined();
  await screen.findByText(/matching arrival streams/);
});

it("keeps a pending variant edit when history takes the reader back to Learn", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
  const pair = demo();
  const editor = () => <input aria-label="Variant draft" />;
  const props = { topology: pair.a.topology, workload: pair.workload, editor };
  router.pathname = "/learn/routing/";
  const { rerender } = render(<ReplayLab {...props} lessons={<Lesson topic="routing" />} />);
  fireEvent.click(screen.getByRole("button", { name: "Run in Compare A/B →" }));
  router.pathname = "/";
  rerender(<ReplayLab {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit B" }));
  fireEvent.change(screen.getByLabelText("Variant draft"), { target: { value: "unsaved" } });
  router.pathname = "/learn/routing/";
  rerender(<ReplayLab {...props} lessons={<Lesson topic="routing" />} />);
  expect(screen.queryByRole("link", { name: "Design" })).toBeNull();
  expect(screen.getByRole("link", { name: "Resume editing A/B" }).getAttribute("href")).toBe("/");
  expect(screen.getByRole("button", { name: "Run in Compare A/B →" }).hasAttribute("disabled")).toBe(true);
  router.pathname = "/";
  rerender(<ReplayLab {...props} />);
  expect(screen.getByDisplayValue("unsaved")).toBeDefined();
});

it("changes the first qualifying load with the latency goal and selected design", () => {
  render(<Learn />);
  fireEvent.click(screen.getByRole("button", { name: "Compare Sharding" }));
  const first = () => screen.getByText(/first tested load/).textContent;
  expect(first()).toContain("150 req/s");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "150" } });
  expect(first()).toContain("200 req/s");
  fireEvent.click(screen.getByRole("button", { name: "Compare API workers" }));
  expect(first()).toContain("150 req/s");
  fireEvent.click(screen.getByRole("button", { name: /^200 / }));
  expect(screen.getByRole("table", { name: "Results at 200 req/s" }).textContent).toContain("561");
  expect(screen.getByRole("button", { name: /Run 200/ }).hasAttribute("disabled")).toBe(true);
});

it.each(changes)("opens every %s load as an editable steady comparison", change => {
  const play = vi.fn();
  render(<StudyContext.Provider value={play}><Learn /></StudyContext.Provider>);
  const services = serviceChoices.some(key => key === change);
  if (services) fireEvent.click(screen.getByRole("button", { name: "Compare Services" }));
  fireEvent.click(screen.getByRole("button", { name: "Compare " + change }));
  for (const { rate } of samples) {
    fireEvent.click(screen.getByRole("button", { name: name => name.startsWith(String(rate) + " req/s") }));
    fireEvent.click(screen.getByRole("button", { name: /in Compare A\/B/ }));
    const pair = trafficPair(change, rate);
    expect(play).toHaveBeenLastCalledWith(pair);
    expect(pair.workload.rateRps).toBe(rate);
    expect(pair.incident).toEqual(steady);
    expect(pair.a.policy.shards).toBe(1);
    const partitions = ["Sharding", "Scale up vs out"].includes(change) ? 3 : 1;
    expect(pair.b.policy.shards).toBe(change === "6 shards" ? 6 : partitions);
    expect(pair.a.topology.nodes.some(n => n.cache)).toBe(services || change === "API workers");
    expect(pair.b.topology.nodes.some(n => n.cache)).toBe(services || change === "API workers" || change === "Cache");
    const copy = readExperiment(writeExperiment(pair, "test")).pair;
    expect(copy.workload).toEqual(pair.workload);
    expect(copy.a.largeDatabase).toBe(pair.a.largeDatabase);
    expect(copy.b.largeDatabase).toBe(pair.b.largeDatabase);
    expect(copy.b.topology).toEqual(pair.b.topology);
  }
});

it("weighs monthly cost against the selected steady goal and warns about unfinished work", () => {
  render(<Learn />);
  fireEvent.click(screen.getByRole("button", { name: "Compare Sharding" }));
  expect(screen.getByText("$298.30/mo")).toBeDefined();
  expect(screen.getByText("$535.04/mo")).toBeDefined();
  expect(screen.getByText(/39 ms lower at \$236.74 more per month. Only B meets/)).toBeDefined();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "150" } });
  expect(screen.getByText(/Keep A to save money/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /^500 req/ }));
  expect(screen.getByText(/Neither meets/)).toBeDefined();
  expect(screen.getByText(/Over 1%/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Compare Cache" }));
  expect(screen.getByText(/\$18.68 more per month/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Compare API workers" }));
  expect(screen.getByText(/\$108.12 more per month/)).toBeDefined();
});

it("uses Study rates and keeps latency visible during a price edit", () => {
  const panel = (service: number) => <PriceContext.Provider value={{
    rates: { ...exampleRates, service, hours: 100 }, change: vi.fn(),
  }}><Learn /></PriceContext.Provider>;
  const { rerender } = render(panel(0.2));
  fireEvent.click(screen.getByRole("button", { name: "Compare API workers" }));
  expect(screen.getByText(/\$60.00 more per month/)).toBeDefined();
  rerender(panel(0));
  expect(screen.getByText(/same monthly cost/)).toBeDefined();
  rerender(panel(NaN));
  expect(screen.getByRole("alert").textContent).toContain("Fix the prices");
  expect(screen.getByText(/p99 · A 157.1 ms/)).toBeDefined();
  expect(screen.queryByText(/NaN/)).toBeNull();
});

it("shows the downside of hedging even when the provisioned monthly price is unchanged", () => {
  render(<Lesson topic="hedged-reads" />);
  expect(screen.getByText(/lower at the same monthly cost/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "600 req/s" }));
  expect(screen.getByText(/higher at the same monthly cost/)).toBeDefined();
  expect(screen.getByText(/1364 more requests/)).toBeDefined();
});

it("subtracts displayed prices when an hourly rate lands on half a cent", () => {
  const rates = { ...exampleRates, hours: 1, service: 0.25, balancer: 0, cache: 0.005,
    database: 0, storage: 0, transfer: 0, requests: 0 };
  render(<PriceContext.Provider value={{ rates, change: vi.fn() }}><Learn /></PriceContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Compare Cache" }));
  expect(screen.getByText("$1.00/mo")).toBeDefined();
  expect(screen.getByText("$1.01/mo")).toBeDefined();
  expect(screen.getByText(/\$0.01 more per month/)).toBeDefined();
});

it("charges large DB compute separately from storage and shows when sharding helps", () => {
  render(<Learn />);
  const large = trafficPair("Scale up vs out", 320);
  expect(large.a.topology.nodes.find(n => n.database)?.database).toMatchObject({
    poolSize: 6, meanReadMs: 16, meanWriteMs: 26,
  });
  expect(screen.getByText("$414.37/mo")).toBeDefined();
  expect(screen.getByText(/\$120.67 more per month/)).toBeDefined();
  expect(screen.getByText(/AWS On-Demand rates/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Compare 6 shards" }));
  fireEvent.click(screen.getByRole("button", { name: /^400 req/ }));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "250" } });
  expect(screen.getByText(/Only B meets the goal/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Compare Scale up" }));
  expect(screen.getByText(/\$116.07 more per month/)).toBeDefined();
});

it("separates the extra worker from the extra service boundary", () => {
  const split = trafficPair("3 vs 3+1", 320);
  const equal = trafficPair("4 vs 3+1", 320);
  expect(split.b.topology).toEqual(equal.b.topology);
  expect(split.b.topology.edges).toContainEqual({ from: "api", to: "pricing", perCallMs: 2 });
  const replicas = (arm: typeof split.a) => arm.topology.nodes.flatMap(n => n.service ? [n.service.instances] : []);
  expect(replicas(split.a)).toEqual([3]);
  expect(replicas(equal.a)).toEqual([4]);
  expect(replicas(split.b)).toEqual([3, 1]);
  expect(replicas(trafficPair("3 vs 2+1", 320).b)).toEqual([2, 1]);
  expect(replicas(trafficPair("API workers", 150).a)).toEqual([1]);
  expect(replicas(trafficPair("API workers", 150).b)).toEqual([4]);
});

it("weighs webhook reply and finish deadlines against the SQS premium", () => {
  const play = vi.fn<(pair: ReturnType<typeof demo>) => void>();
  render(<StudyContext.Provider value={play}><Learn /></StudyContext.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Compare Queues" }));
  expect(screen.getByText("80 req/s", { selector: "b" })).toBeDefined();
  expect(screen.getByText("185.0 ms")).toBeDefined();
  expect(screen.getByText("5.9 ms")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /Run 80 req/ }));
  expect(play.mock.calls[0]?.[0]).toMatchObject({
    workload: { rateRps: 80, durationMs: 60000 }, prices: { volume: 210.24 },
  });
  fireEvent.change(screen.getByLabelText("Extra / mo"), { target: { value: "250" } });
  expect(screen.getByText(/No tested load favors/)).toBeDefined();
  expect(screen.getByText(/exceeds the extra monthly budget/)).toBeDefined();
  fireEvent.change(screen.getByLabelText("Reply p99"), { target: { value: "100" } });
  expect(screen.getByText("60 req/s")).toBeDefined();
  fireEvent.change(screen.getByLabelText("Finish p99"), { target: { value: "150" } });
  expect(screen.getByText(/Neither option/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /^120 req/ }));
  expect(screen.getByRole("row", { name: "Unfinished 92 97" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: /^30 .*Sync/ }));
  expect(screen.getByText(/Sync meets both/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Compare Cache" }));
  expect(screen.getByText(/Can a cache buy time/)).toBeDefined();
});
