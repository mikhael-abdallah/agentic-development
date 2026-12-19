import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

const url = "https://simulator.mikhaelabdallah.com.br/";
const title = "System Design Simulator";
const description =
  "Build distributed systems, inject failures and compare latency, throughput and cost under identical workloads.";
const image = {
  url: url + "simulator-preview-v1.png",
  width: 1200,
  height: 630,
  type: "image/png",
  alt: "Simulated p99 latency under a 10× traffic spike. Four instances reach 1,134 ms and eight reach 609 ms.",
};

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { type: "website", url, title, description, siteName: title, images: [image] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
