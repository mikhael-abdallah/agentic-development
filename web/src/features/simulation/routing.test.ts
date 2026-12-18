import { expect, it } from "vitest";
import { bypass, crosses } from "./routing";

it("routes both ends through clear gaps when components are stacked above them", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 600, y: 0 };
  const others = [{ x: 300,y: 0 },{ x: 0,y:-150 },{ x:600,y:-150 }];
  const points = [a,b,...others];
  expect(crosses(a,b,points)).toBe(true);
  const { path } = bypass(a,b,points,40);
  expect(path).toHaveLength(6);
  for (const [i,p] of path.slice(1).entries()) {
    const prev = path.at(i);
    if (!prev) throw new Error("No prior segment");
    expect(crosses(prev,p,others)).toBe(false);
  }
});

it("handles diagonal corner intersections and obstructed vertical lanes", () => {
  const a = { x: 0,y:0 };
  const b = { x:0,y:400 };
  expect(crosses(a,{x:500,y:500},[{x:300,y:170}])).toBe(true);
  const path = bypass(a,b,[a,b,{x:-210,y:0},{x:0,y:200}],32);
  expect(path.path).toHaveLength(5);
  expect(path.dx).toBeGreaterThan(0);
  expect(() => bypass(a,b,[a,b,{ ...a }],32)).toThrow(/clear SVG route/);
});
