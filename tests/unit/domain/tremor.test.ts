import { expect, test } from "vitest";
import { frontOf, HEIGHT, LAYER, SKY, tremor, WIDTH } from "@/lib/domain/tremor";

const sha = "abcdef0123456789abcdef0123456789abcdef01";
const layer = (y: number) => (y < SKY ? "sky" : y < SKY + LAYER ? "own" : y < SKY + LAYER * 2 ? "types" : y < SKY + LAYER * 3 ? "tests" : "ground");

test("a tremor stops inside the check that noticed, and only a gap breaks the surface", () => {
  expect((["gap", "dismissed", "own-test", "closed", "types", "tests", "unclear"] as const).map((g) => layer(frontOf(g)))).toEqual(["sky", "sky", "own", "own", "types", "tests", "ground"]);
});

test("every trace starts at the bottom, ends where it should, stays in its strip and never changes shape", () => {
  for (const g of ["gap", "own-test", "unclear"] as const) {
    const d = tremor(sha, frontOf(g));
    const points = d.slice(1).split("L").map((p) => p.split(" ").map(Number));
    expect(points[0]).toEqual([WIDTH / 2, HEIGHT - 4]);
    expect(points.at(-1)).toEqual([WIDTH / 2, frontOf(g)]);
    for (const [x] of points) expect(x > 0 && x < WIDTH).toBe(true);
    expect(tremor(sha, frontOf(g))).toBe(d);
  }
});
