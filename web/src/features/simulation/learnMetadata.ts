import type { Metadata } from "next";
import { studies, type Topic } from "./lessons";

export function learnMetadata(topic?: Topic): Metadata {
  const base = "https://simulator.mikhaelabdallah.com.br/";
  const url = base + "learn/" + (topic ? topic + "/" : "");
  const title = (topic ? studies(topic).title : "Learn") + " · System Design Simulator";
  const description = topic ? studies(topic).intro
    : "Follow a request through a distributed system, then replay architecture case studies under different workloads.";
  const images = [{ url: base + "simulator-preview-v1.png", width:1200, height:630,
    alt:"System Design Simulator sample chart comparing four and eight service instances" }];
  return {
    title, description, alternates: { canonical: url },
    openGraph: { type: topic ? "article" : "website", title, description, url, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}
