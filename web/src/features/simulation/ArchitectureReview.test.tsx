import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ArchitectureReview } from "./ArchitectureReview";
import { exampleRates } from "./cost";
import { demo, type Pair } from "./replay";
import { review } from "./review";

vi.mock("./client", async original => ({...await original<typeof import("./client")>(), pause: vi.fn()}));

const hot = [
  { id:"db", rejected:3, queue:3, util:98 },
  { id:"api", rejected:0, queue:0, util:72 },
  { id:"worker", rejected:0, queue:0, util:30 },
];
function report(p99Ms = 100, lost = 0, rate = 300, arrivals = 2500) {
  return Response.json({total:{arrivals,rate,failed:lost,completed:arrivals-lost},
    frames:Array.from({length:40}, () => ({arrivals:10})),
    cohort:{p99Ms, failed:0, pending:lost, completed:arrivals-lost, pools:hot}});
}
function transport(last = 87) {
  const fetcher = vi.fn();
  for (const response of [report(), report(90), report(60,2), report(80,0,280), report(99),
    report(120), report(100), report(95), report(100), report(last)]) {
    fetcher.mockResolvedValueOnce(response);
  }
  vi.stubGlobal("fetch",fetcher);
  return fetcher;
}
const job = () => ({pair:demo(),rates:exampleRates,signal:new AbortController().signal,progress:vi.fn()});

afterEach(() => { vi.unstubAllGlobals(); });

it("validates a single edit on two reserved seeds, keeping the incident, arrival stream and original intact",async () => {
  const requests = transport();
  const input = job();
  const initial = structuredClone(input.pair);
  const result = await review(input);
  expect(result.calls).toBe(10);
  expect(result.rows.map(r => r.reason)).toEqual(["","More loss","Throughput down >1%",
    "p99 gain below 5%","p99 gain below 5%","",""]);
  expect(input.pair).toEqual(initial);
  expect(result.winner?.a).toBe(input.pair.a);
  expect(result.winner?.b.topology.nodes.find(n => n.database)?.database?.poolSize).toBe(4);
  const seeds = new Set<number>();
  for (const [,init] of requests.mock.calls as [string, { body:string }][]) {
    const request = JSON.parse(init.body) as { workload: Pair["workload"]; experiment: { incident: string } };
    seeds.add(request.workload.seed);
    expect(request.experiment).toMatchObject({incident:"surge",drainMs:2000});
    expect(request.workload).toEqual({...initial.workload,seed:request.workload.seed});
  }
  expect(seeds.size).toBe(3);
});

it("withholds the winner on a held-out regression",async () => {
  transport(110);
  const result = await review(job());
  expect(result.winner).toBeUndefined();
  expect(result.message).toMatch(/failed validation/);
});

it("rejects incomplete samples and mismatched streams",async () => {
  const responses = vi.fn().mockResolvedValueOnce(report(99,0,8,99))
    .mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(report()).mockResolvedValueOnce(report(80,0,300,2499));
  vi.stubGlobal("fetch",responses);
  expect((await review(job())).message).toMatch(/1,000/);
  await expect(review(job())).rejects.toThrow(/arrival accounting/);
  await expect(review(job())).rejects.toThrow(/streams differ/);
});

it("returns no change for an uncongested architecture",async () => {
  vi.stubGlobal("fetch",vi.fn().mockImplementation(() => Promise.resolve(report())));
  const result = await review(job());
  expect(result.winner).toBeUndefined();
  expect(result.calls).toBe(6);
});

async function open() {
  const accept = vi.fn();
  render(<ArchitectureReview pair={demo()} accept={accept} rates={exampleRates} disabled={false}/>);
  fireEvent.click(screen.getByText("Architecture review · Test alternatives"));
  fireEvent.click(await screen.findByText("Review A"));
  return accept;
}
it("requires an explicit action to replace B and offers a portable preview", async () => {
  transport();
  const accept = await open();
  await screen.findByText(/Verified on three seeds/);
  expect(screen.getByRole("link").getAttribute("href")).toContain("#compare=");
  expect(screen.getByText("More loss")).toBeDefined();
  expect(accept).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Replace B with verified change"));
  expect(accept).toHaveBeenCalledWith(expect.objectContaining({ customTopology:true, prices:exampleRates }));
});

it("cancels pending work without applying an edit",async () => {
  vi.stubGlobal("fetch",vi.fn().mockImplementation((_path, init: RequestInit) => new Promise((_resolve,reject) => {
    init.signal?.addEventListener("abort",() => { reject(new Error("cancelled")); });
  })));
  const accept = await open();
  fireEvent.click(await screen.findByText("Stop review"));
  await screen.findByText(/Review stopped/);
  expect(accept).not.toHaveBeenCalled();
});

it("checks the local model's prediction independently of which edit wins", async () => {
  const session = { prompt: vi.fn().mockResolvedValue('{"pick":1,"why":"Offload reads"}'), destroy:vi.fn() };
  vi.stubGlobal("LanguageModel", { availability: vi.fn().mockResolvedValue("available"),
    create:vi.fn().mockResolvedValue(session) });
  transport();
  render(<ArchitectureReview pair={demo()} accept={vi.fn()} rates={exampleRates} disabled={false}/>);
  fireEvent.click(screen.getByText("Architecture review · Test alternatives"));
  fireEvent.click(await screen.findByLabelText(/Ask on-device/));
  fireEvent.click(screen.getByText("Review A"));
  await screen.findByText(/Initial test · More loss/);
  expect(screen.getByText(/Verified on three seeds/).textContent).toContain("Add one slot");
  const prompt = session.prompt.mock.calls[0]?.[0] as string;
  expect(prompt).toContain('"pool":1,"type":"service"');
  expect(prompt).toContain('"pool":1,"edit":"Add one worker');
  expect(prompt).toContain('"pool":0,"edit":"Add one slot');
  expect(prompt).not.toContain('"api"');
});
