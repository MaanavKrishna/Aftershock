import type { DrillGroup } from "./drill";

/** The picture's layers, in pixels from the top: the open air, then the project's checks, then the old bug in the ground. */
export const SKY = 76;
export const LAYER = 60;
export const GROUND = 36;
export const HEIGHT = SKY + LAYER * 3 + GROUND;
/** Each trace is drawn in a strip this wide and stretched to fit its column. */
export const WIDTH = 24;

/** How high a tremor gets. The bug's own test is the last thing under the surface, because it is the only thing left there. */
export function frontOf(group: DrillGroup): number {
  if (group === "gap" || group === "dismissed") return 26;
  if (group === "own-test" || group === "closed") return SKY + LAYER / 2;
  if (group === "types") return SKY + LAYER * 1.5;
  if (group === "tests") return SKY + LAYER * 2.5;
  return HEIGHT - GROUND + 18;
}

/** The same bug always gets the same shape, on the server and in the browser. */
const noise = (seed: number, i: number) => Math.abs(Math.sin(seed * 12.9898 + i * 78.233));

/** A shaky line from the bottom up to `front`. It grows as it nears the end, and most of all once it is through the surface. */
export function tremor(sha: string, front: number, calm = false): string {
  const seed = (parseInt(sha.slice(0, 6), 16) || 1) % 997;
  const from = HEIGHT - 4;
  const steps = Math.max(2, Math.round((from - front) / 5));
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const y = from - ((from - front) * i) / steps;
    const near = i / steps;
    const out = y < SKY ? Math.sin((Math.PI * (SKY - y)) / (SKY - front || 1)) : 0;
    const size = i === 0 || i === steps ? 0 : (1.2 + 2.6 * near + 7 * out) * (0.45 + 0.55 * noise(seed, i)) * (calm ? 0.45 : 1);
    return `${(WIDTH / 2 + (i % 2 ? size : -size)).toFixed(1)} ${y.toFixed(1)}`;
  });
  return `M${points.join("L")}`;
}
