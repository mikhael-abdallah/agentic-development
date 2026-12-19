import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { encodeNode } from "@/lib/clipboard";
import { demo } from "@/features/simulation/replay";
import { newNode, type Topology } from "@/lib/topology";

import Home from "./layout";

/**
 * Load the design surface before any test waits for it.
 *
 * The page fetches it on demand, so whichever test needs it first pays for the
 * module being transformed and imported — the canvas and the whole of
 * `@xyflow/react`. On a cold CI runner that took longer than a default
 * `waitFor` allows, and the failure it produced said "expected null not to be
 * null", which reads as a broken page rather than as a slow import. Warming the
 * registry once puts that cost where it belongs.
 */
beforeAll(async () => {
  await import("@/features/canvas/Surface");
});

/** The canvas alone. Every kind names itself twice on this page — once in the
 *  palette and once on whatever was added — so a query that does not say which
 *  one it means finds both. */
function canvasOf(container: HTMLElement): HTMLElement {
  const canvas = container.querySelector<HTMLElement>(".canvas");
  if (canvas === null) {
    throw new Error("the page rendered without a canvas");
  }
  return canvas;
}

/** The page with its design surface actually on screen. The surface is fetched
 *  on demand — see DesignCanvas — so everything about what is drawn on it has
 *  to wait for it to arrive, and a test that did not wait would be asserting
 *  against the placeholder. */
async function pageWithCanvas(): Promise<HTMLElement> {
  const { container } = render(<Home />);
  // Generous, because what is being waited on is a module arriving, not an
  // animation: a slow machine should make this test slow, never flaky.
  await waitFor(
    () => {
      expect(container.querySelector(".react-flow__node")).not.toBeNull();
    },
    { timeout: 15_000 },
  );
  return container;
}

describe("Home", () => {
  it("suspends canvas paste in Compare A/B and restores it in Design", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json([]))));
    const container = await pageWithCanvas();
    const data = { getData: () => encodeNode(newNode("cache", "cache")) };
    const compare = screen.getByRole("button", { name: "Compare A/B" });
    fireEvent.click(compare);
    expect(fireEvent.paste(compare, { clipboardData: data })).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Design" }));
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(1);
    expect(fireEvent.paste(document, { clipboardData: data })).toBe(false);
    await waitFor(() => { expect(container.querySelectorAll(".react-flow__node")).toHaveLength(2); });
  });

  it("renders the simulator heading", () => {
    render(<Home />);
    expect(
      screen.getByRole("heading", { level: 1, name: "System Design Simulator" }),
    ).toBeDefined();
  });

  // What is deliberately not asserted here: that the canvas is absent on the
  // first frame. It is — the surface is fetched on demand — but only until
  // something has loaded the module, and this suite shuffles its tests, so any
  // assertion about the placeholder passes or fails depending on which test ran
  // first. The property that actually matters, that the surface stays out of
  // the first load, is held by the bundle budget: it is 190 kB with the split
  // and 244 kB without, against a gate of 244 kB.
  it("opens on a design with the one client every design needs", async () => {
    const container = await pageWithCanvas();
    expect(within(canvasOf(container)).getByText("Client")).toBeDefined();
  });

  // The page is the only thing that holds both the palette and the canvas, so
  // it is the only place the two can be shown to be wired together.
  it("puts a component on the canvas when the palette is used", async () => {
    const container = await pageWithCanvas();
    expect(container.querySelectorAll(".react-flow__node")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Service/ }));
    await waitFor(
      () => {
        expect(container.querySelectorAll(".react-flow__node")).toHaveLength(2);
      },
      { timeout: 15_000 },
    );
    expect(within(canvasOf(container)).getByText("Service")).toBeDefined();
  });

  // What the settings are for: the component that was clicked, named in the
  // dialog, rather than a panel down the side that could be about anything.
  it("brings up the settings of a component that is clicked", async () => {
    const container = await pageWithCanvas();
    expect(container.querySelector<HTMLDialogElement>("dialog.settings")?.open).toBe(false);
    fireEvent.click(container.querySelectorAll(".react-flow__node")[0] ?? container);
    expect(container.querySelector<HTMLDialogElement>("dialog.settings")?.open).toBe(true);
    expect(screen.getByRole("heading", { name: "Client" })).toBeDefined();
  });

  // A new component arrives with ordinary settings already on it. The dialog
  // opens so they can be changed, not so they have to be: closing it without
  // touching anything leaves a component that runs.
  it("brings up the settings of a component as it is created, already filled in", async () => {
    const container = await pageWithCanvas();
    fireEvent.click(screen.getByRole("button", { name: /Service/ }));
    await waitFor(() => {
      expect(container.querySelector<HTMLDialogElement>("dialog.settings")?.open).toBe(true);
    });
    expect(screen.getByLabelText("Instances")).toHaveProperty("value", "1");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(container.querySelector<HTMLDialogElement>("dialog.settings")?.open).toBe(false);
  });

  // The library and the run settings are siblings, and the load is the one
  // thing they both speak about. Loading a preset has to reach the panel, or
  // the preset states the traffic it was written for and the run measures
  // something else — which is what happened while the workload was held inside
  // the panel and the library could not see it.
  it("takes the load a preset was written for through to the run settings", async () => {
    const preset = {
      id: "url-shortener",
      title: "URL shortener",
      description: "Two operations share one path.",
      goal: "Raise the rate.",
      topology: {
        nodes: [
          { id: "client", kind: "client" },
          { id: "api", kind: "service", service: { instances: 1, meanServiceMs: 8, queueCapacity: 500 } },
        ],
        edges: [{ from: "client", to: "api" }],
      },
      workload: {
        rateRps: 300,
        operations: [
          { name: "resolve", kind: "read", share: 0.95 },
          { name: "shorten", kind: "write", share: 0.05 },
        ],
        durationMs: 60_000,
        seed: 1,
        warmupFraction: 0.2,
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve(JSON.stringify([preset])),
        }),
      ),
    );
    render(<Home />);
    await waitFor(() => {
      expect(screen.getByText("URL shortener")).toBeDefined();
    });
    // The default load offers `read` and `write`, so finding the preset's own
    // names is the whole assertion — and their absence beforehand is what says
    // the fixture is not simply agreeing with the default.
    expect(screen.queryByDisplayValue("resolve")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /URL shortener/ }));
    expect(screen.getByDisplayValue("resolve")).toBeDefined();
    expect(screen.getByDisplayValue("shorten")).toBeDefined();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function edit(side: string) {
  click("Edit " + side);
  const editor = screen.getByRole("region", { name: "Edit architecture " + side });
  await waitFor(() => { expect(editor.querySelectorAll(".react-flow__node")).toHaveLength(6); }, { timeout: 15_000 });
  return editor;
}

async function openComparison() {
  const { a, workload } = demo();
  const runs: Topology[] = [];
  const total = { completed: 1, arrivals: 1, time: 1, rate: 1, p50: 2, p95: 2, p99: 2, queue: 0, util: 1 };
  vi.stubGlobal("fetch", vi.fn((url: string, options: RequestInit) => {
    if (url === "/scenarios") {
      return Promise.resolve(Response.json([{ id: "custom", title: "A saved system", description: "", goal: "", topology: a.topology, workload }]));
    }
    const body = JSON.parse(typeof options.body === "string" ? options.body : "") as { topology: Topology };
    runs.push(body.topology);
    return Promise.resolve(Response.json({ total, frames: [total], calls: {} }));
  }));
  render(<Home />);
  fireEvent.click(await screen.findByText("A saved system"));
  await screen.findByText("API East", {}, { timeout: 15_000 });
  click("Compare A/B");
  await screen.findByText("Full run");
  return { original: a.topology, runs };
}

// These flows load the lazy canvas several times. Allow the individual
// 15-second canvas waits to report which surface failed to appear on CI.
it("rejects incomplete wiring in A and discards the draft on cancel", { timeout: 20_000 }, async () => {
  await openComparison();
  const aEditor = await edit("A");
  fireEvent.click(within(aEditor).getByRole("button", { name: /^Cache/ }));
  click("Done");
  expect(screen.getByRole("button", { name: "Apply to A" })).toHaveProperty("disabled", true);
  click("Cancel");
  const next = await edit("A");
  fireEvent.click(within(next).getByText("API West"));
  fireEvent.change(within(next).getByLabelText("Instances"), { target: { value: "7" } });
  click("Done");
  click("Apply to A");
  expect(screen.getByText(/worker · Service · Instances/)).toBeDefined();
});

it("runs an edited B independently of A and the source canvas", { timeout: 20_000 }, async () => {
  const { original, runs } = await openComparison();
  const bEditor = await edit("B");
  fireEvent.click(within(bEditor).getByText("API East"));
  fireEvent.change(within(bEditor).getByLabelText("Instances"), { target: { value: "9" } });
  click("Done");
  click("Apply to B");
  expect(screen.getByText(/api · Service · Instances/)).toBeDefined();
  expect(screen.getByText(/previous run/)).toBeDefined();
  click("Run comparison");
  await waitFor(() => { expect(screen.queryByText(/previous run/)).toBeNull(); });
  expect(runs.at(-2)).toEqual(original);
  expect(runs.at(-1)?.nodes.find(n => n.id === "api")?.service?.instances).toBe(9);
  click("Design");
  fireEvent.click(await screen.findByText("API East", {}, { timeout: 15_000 }));
  expect(screen.getByLabelText("Instances")).toHaveProperty("value", "3");
});
