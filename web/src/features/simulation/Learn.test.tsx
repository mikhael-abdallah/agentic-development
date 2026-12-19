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
import { changes, samples, trafficPair } from "./traffic";
import { StudyContext } from "./StudyContext";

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
  fireEvent.click(screen.getByRole("button", { name: "Compare " + change }));
  for (const { rate } of samples) {
    fireEvent.click(screen.getByRole("button", { name: name => name.startsWith(String(rate) + " req/s") }));
    fireEvent.click(screen.getByRole("button", { name: /in Compare A\/B/ }));
    const pair = trafficPair(change, rate);
    expect(play).toHaveBeenLastCalledWith(pair);
    expect(pair.workload.rateRps).toBe(rate);
    expect(pair.incident).toEqual(steady);
    expect(pair.a.policy.shards).toBe(1);
    expect(pair.b.policy.shards).toBe(change === "Sharding" ? 3 : 1);
    expect(pair.a.topology.nodes.some(n => n.cache)).toBe(change === "API workers");
    expect(pair.b.topology.nodes.some(n => n.cache)).toBe(change !== "Sharding");
    expect(pair.a.topology.nodes.find(n => n.service)?.service?.instances).toBe(change === "API workers" ? 1 : 4);
    expect(pair.b.topology.nodes.find(n => n.service)?.service?.instances).toBe(4);
    expect(readExperiment(writeExperiment(pair, "test")).pair.workload).toEqual(pair.workload);
  }
});
