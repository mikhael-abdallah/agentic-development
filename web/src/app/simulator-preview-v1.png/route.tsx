import { ImageResponse } from "next/og";

// Export a real PNG alongside index.html. The deployed server runs Go only.
export const dynamic = "force-static";

const gold = "#efc16e";
const blue = "#8abaff";
const mint = "#54dfbe";

// Rounded p99 in milliseconds for the 40 intervals plotted in docs/replay.svg.
// The aggregate p99 for each design comes from the README's full-window run.
const four = [
  82, 73, 51, 77, 116, 95, 103, 56, 64, 94, 1012, 1139, 1194, 991, 1151, 1153, 993, 1010, 1162,
  1105, 1102, 1055, 1041, 1077, 1182, 1052, 106, 78, 62, 81, 62, 71, 118, 100, 102, 103, 117,
  143, 66, 74,
];
const eight = [
  82, 73, 44, 77, 116, 95, 102, 56, 64, 91, 537, 741, 616, 619, 617, 616, 626, 630, 661, 618,
  603, 641, 632, 630, 598, 80, 95, 78, 62, 81, 62, 71, 118, 100, 103, 103, 114, 156, 66, 74,
];

function series(values: number[]) {
  return values.map((v, i) => [13.2 + 26.4 * i, 205 - v * 0.15].join(",")).join(" ");
}

function Plot() {
  return (
    <svg width="1056" height="210" viewBox="0 0 1056 210">
      {[5, 55, 105, 155, 205].map((y) => (
        <path key={y} d={"M0 " + String(y) + "h1056"} stroke="#343945" strokeWidth="2" />
      ))}
      <rect x="264" y="0" width="369.6" height="205" fill="#292625" fillOpacity=".8" />
      <path d="M264 0v205M633.6 0v205" stroke={gold} strokeDasharray="6 7" strokeWidth="2" />
      {[
        { values: four, color: blue },
        { values: eight, color: mint },
      ].map(({ values, color }) => (
        <g key={color}>
          <polygon
            points={"13.2,205 " + series(values) + " 1042.8,205"}
            fill={color}
            fillOpacity=".12"
          />
          <polyline
            points={series(values)}
            stroke={color}
            strokeWidth="7"
            fill="none"
            strokeLinejoin="round"
          />
        </g>
      ))}
    </svg>
  );
}

function Mark() {
  return (
    <svg
      width="68"
      height="68"
      viewBox="0 0 32 32"
      stroke={gold}
      strokeWidth="2.4"
      fill="none"
    >
      <path d="M8 16h5q3 0 3-3V9q0-3 3-3h4M8 16h5q3 0 3 3v4q0 3 3 3h4" />
      <rect x="1.5" y="12" width="8" height="8" rx="2" />
      <rect x="22.5" y="2" width="8" height="8" rx="2" />
      <rect x="22.5" y="22" width="8" height="8" rx="2" />
    </svg>
  );
}

export function GET() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          background: "#12141a",
          color: "#fafbff",
          width: "100%",
          height: "100%",
          padding: "48px 72px",
          fontWeight: 700,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            fontSize: 76,
            letterSpacing: -3,
            WebkitTextStroke: "1.8px #fafbff",
          }}
        >
          <Mark />
          <span style={{ marginLeft: 24 }}>System Design Simulator</span>
        </div>
        <span style={{ fontSize: 38, marginTop: 12, color: "#c4cbd9", fontWeight: 400 }}>
          Design, simulate &amp; break distributed systems.
        </span>
        <div
          style={{
            display: "flex",
            width: "100%",
            justifyContent: "space-between",
            fontSize: 32,
            paddingTop: 29,
            marginTop: 47,
            marginBottom: 25,
            borderTop: "2px solid #41444e",
          }}
        >
          <span>p99 latency</span>
          <span style={{ color: blue }}>4 instances · 1,134 ms</span>
          <span style={{ color: mint }}>8 instances · 609 ms</span>
        </div>
        <Plot />
        <div style={{ display: "flex", color: "#b3bdd0", fontSize: 28, marginTop: 10 }}>
          <span>0 s</span>
          <span style={{ color: gold, marginLeft: 300 }}>10× traffic spike</span>
          <span style={{ marginLeft: "auto" }}>48 s</span>
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
