"use client";

import { useState, type ReactNode } from "react";

import { DesignCanvas } from "@/features/canvas/DesignCanvas";
import { useDesign, type DesignController } from "@/features/canvas/useDesign";
import { SettingsDialog } from "@/features/inspector/SettingsDialog";
import { Palette } from "@/features/palette/Palette";
import { Library } from "@/features/simulation/Library";
import { SimulationPanel } from "@/features/simulation/SimulationPanel";
import { ReplayLab, type VariantProps } from "@/features/simulation/ReplayLab";
import { whyNotRun } from "@/lib/design";
import { contractsOf } from "@/lib/describe";
import { type NodeKind, type Workload, defaultWorkload } from "@/lib/topology";

interface SurfaceProps {
  controller: DesignController;
  workload: Workload;
  children?: ReactNode;
}

function Editor({ controller, workload, children }: Readonly<SurfaceProps>) {
  // Whether the settings are up. Which component they are for is deliberately
  // not held here: it is whichever the design has selected, so there is one
  // answer to "what is being edited" rather than two that can disagree.
  const [editing, setEditing] = useState(false);
  const selected = controller.design.topology.nodes.find(
    (node) => node.id === controller.design.selected,
  );

  // A new component arrives already selected and already carrying ordinary
  // settings, so opening them on it needs nothing but saying so. The dialog is
  // there to change those settings, not to demand them: closing it without
  // touching anything leaves a component that runs.
  const addAndEdit = (kind: NodeKind) => {
    controller.add(kind);
    setEditing(true);
  };

  return <>
    <div className="workspace__body">
      <Palette onAdd={addAndEdit} />
      <DesignCanvas
        controller={controller}
        onEdit={() => {
          setEditing(true);
        }}
      />
      {children}
    </div>
    <SettingsDialog
      node={selected}
      operations={workload.operations.map((operation) => operation.name)}
      wiring={contractsOf(controller.design.topology, selected?.id ?? "")}
      open={editing && selected !== undefined}
      onChange={controller.replace}
      onRemove={(id) => {
        controller.drop(id);
        setEditing(false);
      }}
      onClose={() => {
        setEditing(false);
      }}
    />
  </>;
}

function VariantEditor({ initial, side, workload, cancel, apply }: Readonly<VariantProps>) {
  const controller = useDesign(initial);
  const issue = whyNotRun(controller.design.topology);
  return <section className="rp-editor" aria-label={"Edit architecture " + side}>
    <div className="rp-bar">
      <strong>Editing <span className={side === "A" ? "rp-a" : "rp-b"}>Architecture {side}</span></strong>
      <p role="status">{issue ?? "Changes stay in this comparison. Your original design is safe."}</p>
      <button type="button" onClick={cancel}>Cancel</button>
      <button type="button" disabled={!!issue} onClick={() => { apply(controller.design); }}>Apply to {side}</button>
    </div>
    <Editor controller={controller} workload={workload} />
  </section>;
}

export default function Workspace({ children }: Readonly<{ children?: ReactNode }>) {
  const controller = useDesign();
  // The load, here rather than in the panel that draws it, because the library
  // beside that panel can replace it: a preset states the traffic it was
  // written for, and the two are siblings. Held above them both, there is one
  // answer to what is being offered rather than two that can disagree.
  const [workload, setWorkload] = useState<Workload>(defaultWorkload);
  return (
    <main className="workspace">
      <ReplayLab topology={controller.design.topology} positions={controller.design.positions}
        workload={workload} editor={VariantEditor} lessons={children}>
        <Editor controller={controller} workload={workload}>
          <div className="workspace__side">
            <SimulationPanel
              topology={controller.design.topology}
              workload={workload}
              onWorkloadChange={setWorkload}
            />
            <Library
              topology={controller.design.topology}
              onLoad={(design, offered) => {
                controller.load(design);
                // Only when the thing loaded came with one. A saved design is a
                // topology and nothing else, and replacing a tuned load with a
                // default nobody asked for would be the same defect in reverse.
                if (offered !== undefined) {
                  setWorkload(offered);
                }
              }}
            />
          </div>
        </Editor>
      </ReplayLab>
    </main>
  );
}
