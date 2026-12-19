// @vitest-environment node
import { expect, it } from "vitest";
import { metadata } from "./layout";
import { dynamic, GET } from "./simulator-preview-v1.png/route";

it("points social crawlers to the public, statically exported PNG", async () => {
  const url = "https://simulator.mikhaelabdallah.com.br/";
  const image = url + "simulator-preview-v1.png";
  expect(metadata.alternates?.canonical).toBe(url);
  expect(metadata.openGraph).toMatchObject({
    type: "website",
    url,
    title: metadata.title,
    description: metadata.description,
    images: [{ url: image, width: 1200, height: 630, type: "image/png" }],
  });
  expect(metadata.twitter).toMatchObject({
    card: "summary_large_image",
    images: [{ url: image }],
  });
  expect(dynamic).toBe("force-static");

  const response = GET();
  expect(response.headers.get("content-type")).toBe("image/png");
  const bytes = new DataView(await response.arrayBuffer());
  expect(bytes.getUint32(0)).toBe(0x89504e47);
  expect(bytes.getUint32(16)).toBe(1200);
  expect(bytes.getUint32(20)).toBe(630);
  expect(bytes.byteLength).toBeLessThan(1024 * 1024);
});
