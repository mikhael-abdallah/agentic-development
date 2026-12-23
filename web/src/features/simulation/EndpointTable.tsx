import type { Report } from "./replay";

function readings(report: Report) {
  return new Map(Object.entries(report.endpoints ?? {}));
}

type Reading = NonNullable<Report["endpoints"]>[string];

function values(point?: Reading) {
  if (!point) return <>—</>;
  const p99 = point.completed ? point.p99.toFixed(1) : "—";
  return <><b>{p99}</b><br />{point.failed} / {point.arrivals - point.completed - point.failed}</>;
}

export function EndpointTable({ a, b }: Readonly<{ a: Report; b: Report }>) {
  const left = readings(a);
  const right = readings(b);
  return <>
    <table className="endpoint-table">
      <caption>Reply p99 (ms) above failed / unfinished</caption>
      <thead><tr><th>Operation</th><th className="rp-a">A</th><th className="rp-b">B</th></tr></thead>
      <tbody>{Array.from(new Set([...left.keys(), ...right.keys()]), name =>
        <tr key={name}><th>{name} ({left.get(name)?.arrivals ?? 0})</th>
          <td>{values(left.get(name))}</td><td>{values(right.get(name))}</td></tr>)}</tbody>
    </table>
    <small>Counts follow arrivals after warmup to the end of the run. A queued reply means acceptance.</small>
  </>;
}
