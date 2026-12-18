import { useEffect, useRef, useState } from "react";
import { fromLink, maxBytes, readExperiment, shareURL, writeExperiment } from "./experiment";
import { drawing } from "./drawing";
import type { Pair } from "./replay";

const keyPrefix = "simulator.experiment.";
type Preview = ReturnType<typeof readExperiment>;

function download(text: string, name: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); }, 1000);
}

async function currentRevision() {
  try {
    const request = await fetch("/revision.txt", { cache: "no-store" });
    const text = (await request.text()).trim();
    if (request.ok && /^[a-f0-9]{40}$/.test(text)) return text;
  } catch {
    // Local exports and offline sessions have no deployment metadata.
  }
  return "";
}

function saved() {
  return Object.keys(localStorage).filter(k => k.startsWith(keyPrefix)).sort((a,b) => a.localeCompare(b));
}

function Snapshot({ preview, revision, accept }: Readonly<{
  preview: Preview; revision: string; accept: () => void;
}>) {
  const { workload, incident, a, b } = preview.pair;
  return <div className="transfer-preview">
    <strong>{incident.title} · {workload.rateRps} req/s · seed {workload.seed}</strong>
    <p>A · {a.label} ({a.topology.nodes.length} nodes)<br/>B · {b.label} ({b.topology.nodes.length} nodes)</p>
    {(!revision || revision !== preview.revision) &&
      <p>Engine revision differs or is unknown. Recomputed metrics may change.</p>}
    {preview.pair.prices && <p>Includes a USD price list for this fork. Saved defaults stay unchanged.</p>}
    <p>This replaces the Fork tab only. Save its edits first. No simulations will run until you choose Run comparison.</p>
    <button type="button" className="transfer-primary" onClick={accept}>Open as fork</button>
  </div>;
}

function message(error: unknown) {
  if (error instanceof SyntaxError || error instanceof URIError) return "Invalid or incomplete experiment.";
  return error instanceof Error ? error.message : "Could not open this experiment.";
}

function useTransfer(editing: boolean) {
  const seen = useRef<string | undefined>(undefined);
  const modal = useRef<HTMLDialogElement>(null);
  const [revision, version] = useState("");
  const [note, say] = useState("");
  const [preview, load] = useState<Preview>();
  const [keys, update] = useState<string[]>([]);
  const pending = useRef(0);

  function start(shared?: Preview) {
    pending.current++;
    say("");
    load(shared);
    modal.current?.showModal();
    try { update(saved()); } catch { say("Browser storage unavailable. You can still use JSON."); }
    void currentRevision().then(version);
  }

  useEffect(() => {
    if (editing) return;
    function read() {
      seen.current = location.hash;
      try {
        const shared = fromLink();
        if (shared) start(shared);
      } catch (error) { start(); say(message(error)); }
    }
    if (seen.current !== location.hash) read();
    window.addEventListener("hashchange", read);
    return () => { window.removeEventListener("hashchange", read); };
  }, [editing]);

  async function inspect(input: string | File) {
    const ticket = ++pending.current;
    load(undefined);
    say("");
    try {
      if (typeof input !== "string" && input.size > maxBytes) throw new Error("Choose a file under 512 KiB.");
      const raw = typeof input === "string" ? localStorage.getItem(input) : await input.text();
      if (ticket === pending.current) load(readExperiment(raw ?? ""));
    } catch (error) { if (ticket === pending.current) say(message(error)); }
  }
  return { modal, note, say, keys, update, preview, revision, start, inspect };
}

function Archive({ state, pair }: Readonly<{ state: ReturnType<typeof useTransfer>; pair: Pair }>) {
  const [name, label] = useState("");
  function save() {
    try {
      const key = keyPrefix + name.trim();
      if (localStorage.getItem(key) !== null) throw new Error("Choose a new name to keep both copies.");
      localStorage.setItem(key, writeExperiment(pair, state.revision));
      state.update(saved());
      label("");
      state.say("Saved in this browser.");
    } catch (error) { state.say(message(error)); }
  }
  return <>
    <div className="transfer-actions">
      <input aria-label="Experiment name" placeholder="Experiment name" maxLength={56} value={name}
        onChange={event => { label(event.target.value); }} />
      <button type="button" onClick={save} disabled={!name.trim()}>Save a copy</button>
    </div>
    {state.keys.map(key => <div key={key} className="transfer-actions">
      <button type="button" onClick={() => { void state.inspect(key); }}>{key.slice(keyPrefix.length)}</button>
      <button type="button" onClick={() => {
        try { localStorage.removeItem(key); state.update(saved()); }
        catch (error) { state.say(message(error)); }
      }}>Delete saved copy</button>
    </div>)}
    <label>Import JSON<input type="file" accept=".json,application/json" onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) void state.inspect(file);
    }} /></label>
  </>;
}

export function Transfer({ pair, fork, visible: open, editing = false }: Readonly<{
  pair: Pair; fork: (pair: Pair) => void; visible: boolean; editing?: boolean;
}>) {
  const state = useTransfer(editing);
  const visible = open && !editing;
  const { modal, note, say, preview, revision } = state;
  const [url, show] = useState("");
  async function send(format: "link" | "json" | "a" | "b") {
    show("");
    try {
      if (format === "a" || format === "b") {
        download(drawing(format === "a" ? pair.a : pair.b), "architecture-" + format + ".svg", "image/svg+xml");
        return;
      }
      const raw = writeExperiment(pair, revision);
      if (format === "json") { download(raw, "experiment.json", "application/json"); return; }
      const link = shareURL(raw);
      show(link);
      try { await navigator.clipboard.writeText(link); say("Link copied."); }
      catch { say("Select and copy the link below."); }
    } catch (error) { say(message(error)); }
  }

  return <>
    {visible && <button type="button" onClick={() => { show(""); state.start(); }}>Share / import</button>}
    <dialog className="transfer" ref={modal} aria-label="Share or import an experiment">
      <div className="rp-row"><strong>A/B experiment</strong>
        <button type="button" onClick={() => { modal.current?.close(); }}>Close</button>
      </div>
      {preview && <Snapshot preview={preview} revision={revision} accept={() => {
        modal.current?.close();
        fork(preview.pair);
      }} />}
      {visible && <>
        <p>Export the current settings for both designs, traffic, incident and rates in USD. Anyone with the link can read these details.</p>
        <div className="transfer-actions">
          <button type="button" className="transfer-primary" onClick={() => { void send("link"); }}>Copy link</button>
          <button type="button" onClick={() => { void send("json"); }}>Export JSON</button>
          <button type="button" onClick={() => { void send("a"); }}>SVG A</button>
          <button type="button" onClick={() => { void send("b"); }}>SVG B</button>
        </div>
        {url && <input aria-label="Share link" readOnly value={url} onFocus={e => { e.target.select(); }} />}
        <Archive state={state} pair={pair} />
      </>}
      <p role="status">{note}</p>
    </dialog>
  </>;
}
