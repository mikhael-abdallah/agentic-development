import type { Scenario, Topology, Workload } from "@/lib/topology";

/**
 * Where the engine is.
 *
 * Empty by default, which means "the origin this page came from". That is the
 * shape the container has — one Go binary serving both the exported page and
 * the JSON routes — so the default is the deployment, not a guess. The
 * override exists for running `next dev` against `engined` on another port.
 */
const ENGINE = process.env.NEXT_PUBLIC_ENGINE_URL ?? "";

interface Latency {
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

interface NodeStats {
  served: number;
  dropped: number;
  utilization: number;
}

/**
 * A finished simulation.
 *
 * `nodes` is a Map rather than the object the wire carries, because the keys
 * are component ids the user chose and an object indexed by user input is the
 * shape prototype pollution takes. Converting once, here, keeps every reader
 * downstream from having to think about it.
 */
export type Queues = Record<string, {
  completionP99Ms?: number;
  accepted: number; processed: number; failed: number; rejected: number; waiting: number; inFlight: number; peak: number;
}>;

export interface SimulationResult {
  queues?: Queues;
  arrived: number;
  completed: number;
  dropped: number;
  throughputRps: number;
  latency: Latency;
  nodes: Map<string, NodeStats>;
  /** The busiest component. Empty when nothing in the design has a capacity —
   *  a chain of caches has no queue to form anywhere. */
  bottleneck: string;
}

interface SimulationBody {
  queues?: Queues;
  arrived: number;
  completed: number;
  dropped: number;
  throughputRps: number;
  latency: Latency;
  nodes: Record<string, NodeStats>;
  bottleneck?: string;
}

// A failed pair has no usable result. Cancel its other request and any
// scheduled retry without cancelling the caller's entire experiment.
export async function together<T>(start: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal) {
  const group = new AbortController();
  const signal = parent ? AbortSignal.any([parent, group.signal]) : group.signal;
  try {
    return await start(signal);
  } catch (error) {
    group.abort();
    throw error;
  }
}

function retryDelay(value: string | null, attempt: number) {
  const fallback = 500 * 2 ** attempt;
  if (!value) return fallback;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isNaN(delay) ? fallback : Math.max(fallback, delay);
}

export function pause(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    function cancel() {
      clearTimeout(timer);
      reject(new DOMException("Simulation cancelled", "AbortError"));
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

async function request(path: string, init: RequestInit) {
  try {
    return await fetch(`${ENGINE}${path}`, init);
  } catch {
    init.signal?.throwIfAborted();
    throw new Error("the engine could not be reached");
  }
}

// Rate limits can come from the proxy as HTML. Only replay a refused,
// side-effect-free simulation, with the same serialized input and seed.
async function read(path: string, init: RequestInit, attempt = 0): Promise<{ response: Response; text: string }> {
  init.signal?.throwIfAborted();
  const response = await request(path, init);
  const text = await response.text();
  if (response.status !== 429) return { response, text };

  const delay = retryDelay(response.headers.get("Retry-After"), attempt);
  if (delay > 3000) {
    throw new Error(`The simulator is busy (429). Try again in ${String(Math.ceil(delay / 1000))} seconds.`);
  }
  if (path !== "/simulate" || attempt >= 2) {
    throw new Error("The simulator is busy (429). Wait a few seconds and try again.");
  }
  // Stagger A and B when both were turned away at the same time.
  const [jitter = 0] = crypto.getRandomValues(new Uint8Array(1));
  await pause(delay + jitter, init.signal);
  return read(path, init, attempt + 1);
}

export async function ask(path: string, init: RequestInit): Promise<unknown> {
  const { response, text } = await read(path, init);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`the engine answered ${String(response.status)} with something that is not JSON`);
  }
  if (!response.ok) {
    const reason = (body as { error?: string }).error;
    throw new Error(reason ?? `the engine answered ${String(response.status)}`);
  }
  return body;
}

function resultOf(body: SimulationBody): SimulationResult {
  return {
    ...(body.queues && { queues: body.queues }),
    arrived: body.arrived,
    completed: body.completed,
    dropped: body.dropped,
    throughputRps: body.throughputRps,
    latency: body.latency,
    nodes: new Map(Object.entries(body.nodes)),
    bottleneck: body.bottleneck ?? "",
  };
}

export async function simulate(
  topology: Topology,
  workload: Workload,
  signal?: AbortSignal,
): Promise<SimulationResult> {
  const body = await ask("/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topology, workload }),
    signal,
  });
  return resultOf(body as SimulationBody);
}

/**
 * The designs the engine ships with.
 *
 * They come from the engine rather than from a copy in this bundle, because a
 * preset is only useful if it is the one the simulator will actually run — and
 * the engine refuses to start at all if any of them stopped validating. A copy
 * here would be a second answer to what the shortener is.
 */
export async function scenarios(signal?: AbortSignal): Promise<Scenario[]> {
  return (await ask("/scenarios", { signal })) as Scenario[];
}
