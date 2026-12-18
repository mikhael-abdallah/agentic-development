import { afterEach, expect, it, vi } from "vitest";
import { forecast, ready } from "./forecast";

const facts = { pools:[], incident:"none", rate:400, latency:220, lost:3 };
const signal = new AbortController().signal;
const choose = (parent = signal) => forecast(facts, [{name:"private · Add one worker",pool:2}], parent);
function local() {
  const session = { prompt:vi.fn(),destroy:vi.fn() };
  vi.stubGlobal("LanguageModel", { availability:async () => Promise.resolve("available"),
    create:async () => Promise.resolve(session) });
  return session;
}
afterEach(() => { vi.unstubAllGlobals(); });

it("allows a known edit and excludes component labels from the prompt",async () => {
  const session = local();
  session.prompt.mockResolvedValueOnce('{"pick":0,"why":"Reduce queueing"}');
  expect(await choose()).toEqual({name:"private · Add one worker",why:"Reduce queueing"});
  expect(session.prompt.mock.calls[0]?.[0]).not.toContain("private");
  expect(session.prompt.mock.calls[0]?.[0]).toContain('"pool":2');
  expect(session.destroy).toHaveBeenCalledOnce();
});

it("rejects unlisted edits, malformed output and downloads",async () => {
  const session = local();
  session.prompt.mockResolvedValueOnce('{"pick":-1,"why":"buy everything"}').mockResolvedValueOnce("bad");
  expect(await choose()).toHaveProperty("error");
  expect(await choose()).toHaveProperty("error");
  const create = vi.fn();
  vi.stubGlobal("LanguageModel", {availability:vi.fn().mockResolvedValueOnce("downloadable").mockRejectedValueOnce(new Error("denied")),create});
  expect(await choose()).toHaveProperty("error");
  expect(await ready()).toBe(false);
  expect(create).not.toHaveBeenCalled();
});

it("honors cancellation even when inference rejects",async () => {
  const session=local();
  session.prompt.mockRejectedValueOnce(new Error("stopped"));
  await expect(choose(AbortSignal.abort())).rejects.toThrow();
  expect(session.destroy).toHaveBeenCalledOnce();
});
