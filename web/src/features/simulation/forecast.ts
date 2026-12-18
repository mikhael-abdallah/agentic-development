// Inference is optional. The model selects an existing move and cannot
// submit a topology, change the experiment, set a score or call a tool.
interface Session {
  prompt: (text: string, options: { signal: AbortSignal; responseConstraint: object }) => Promise<string>;
  destroy: () => void;
}
interface LocalModel {
  availability: () => Promise<string>;
  create: (options: { signal: AbortSignal }) => Promise<Session>;
}
interface Facts {
  incident: string; rate: number; latency: number; lost: number;
  pools: { pool: number; type: string; rejected: number; queue: number; util: number }[];
}
type Prediction = { name: string; why: string } | { error: string };

function model() {
  return (globalThis as { LanguageModel?: LocalModel }).LanguageModel;
}

export async function ready() {
  try { return await model()?.availability() === "available"; }
  catch { return false; }
}

function parse(text: string, choices: string[]): Prediction {
  const result = JSON.parse(text) as { pick?: number; why?: string };
  const { pick, why } = result;
  const name = typeof pick === "number" && Number.isInteger(pick) && pick >= 0 ? choices.at(pick) : undefined;
  if (!name || typeof why !== "string" || !why.trim() || why.length > 280) {
    return { error: "Unusable prediction. Scoring measurements only." };
  }
  return { name, why };
}

export async function forecast(facts: Facts, edits: { name: string; pool?: number }[], parent: AbortSignal): Promise<Prediction> {
  const engine = model();
  let session: Session | undefined;
  try {
    if (!engine || !edits.length || !await ready()) return { error: "Local model unavailable." };
    const signal = AbortSignal.any([parent, AbortSignal.timeout(15000)]);
    session = await engine.create({ signal });
    const choices = edits.map(({name,pool},index) => ({ index, pool, edit:name.split(" · ").at(-1) }));
    const text = "Predict the single edit most likely to reduce p99 with no extra losses. " +
      "Pick its index. Explain the mechanism in one short sentence without inventing results. " +
      JSON.stringify({ baseline: facts, choices });
    const responseConstraint = { type:"object", required:["pick","why"], properties:{
      pick:{ type:"integer", enum: choices.map((_,i) => i) }, why:{ type:"string" },
    }};
    return parse(await session.prompt(text, { signal, responseConstraint }), edits.map(e => e.name));
  } catch {
    parent.throwIfAborted();
    return { error:"Prediction unavailable. Scoring measurements only." };
  } finally { session?.destroy(); }
}
