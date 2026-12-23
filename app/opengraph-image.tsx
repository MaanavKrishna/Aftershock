import { ImageResponse } from "next/og";
import { CASE, n } from "@/components/site/bench";

export const alt = "Aftershock: if an old bug came back, would your tests notice?";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/**
 * The image renderer can't read CSS variables, so these are the Fault Line dark-theme token values
 * from app/globals.css: canvas, s1, border-strong, fg, fg-2, fg-3, recur, proven. The logo tile is inverted (fg),
 * so its check uses the light-theme proven value.
 */
const T = { canvas: "#08090C", s1: "#0F1115", line: "rgba(255,255,255,0.14)", fg: "#EDEFF3", fg2: "#A9B0BC", fg3: "#828A98", recur: "#FF7A45", proven: "#3DD68C", provenOnLight: "#16794A" };

const W = 1040;
const H = 132;
const MID = H / 2;
const FIELD = { x: 170, rows: 14, gap: 9 };
const GATE = 940;
const bump = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));

/** Social card: one real bug passes every one of a project's tests (one dot each) and is stopped by the new one. */
export default function OpenGraph() {
  const wave: string[] = [];
  for (let x = 0, i = 0; x < GATE; x += 7, i++) {
    const amp = 7 + 40 * bump(x, 90, 45) + 44 * bump(x, 350, 80) + 26 * bump(x, 520, 50) + 48 * bump(x, 680, 80) + 40 * bump(x, 860, 45);
    wave.push(`${i ? "L" : "M"}${x} ${(MID + (i % 2 ? 1 : -1) * amp).toFixed(1)}`);
  }
  const top = MID - (FIELD.rows * FIELD.gap) / 2 + FIELD.gap / 2;
  const dots = Array.from({ length: CASE.tests }, (_, i) => `M${FIELD.x + Math.floor(i / FIELD.rows) * FIELD.gap * 0.86} ${(top + (i % FIELD.rows) * FIELD.gap).toFixed(1)}h.01`).join("");
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 80, background: T.canvas, backgroundImage: `radial-gradient(circle at 50% 0%, ${T.s1}, ${T.canvas} 70%)`, color: T.fg, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 32, fontWeight: 600 }}>
          <div style={{ display: "flex", width: 52, height: 52, borderRadius: 14, background: T.fg, alignItems: "center", justifyContent: "center" }}>
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1.5 13h2l1.6-6 2.6 11 2.1-8.5 1.6 3.5h1.1" stroke={T.canvas} />
              <path d="m14.6 13 2.7 2.8 5.2-6.3" stroke={T.provenOnLight} />
            </svg>
          </div>
          Aftershock
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 76, fontWeight: 700, letterSpacing: -2.5, lineHeight: 1.04 }}>
          <span>If an old bug came back,</span>
          <span style={{ color: T.fg2 }}>would your tests notice?</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
            <path d={dots} fill="none" stroke={T.fg3} strokeWidth="3" strokeLinecap="round" />
            <path d={`${wave.join(" ")} L${GATE} ${MID}`} fill="none" stroke={T.recur} strokeWidth="2.5" />
            <rect x={GATE - 4} y="3" width="8" height={H - 6} rx="4" fill={T.proven} />
            <path d={`M${GATE} ${MID}H${W}`} fill="none" stroke={T.proven} strokeWidth="3" />
          </svg>
          <div style={{ display: "flex", position: "relative", height: 26, fontSize: 21, color: T.fg3 }}>
            <span style={{ position: "absolute", left: 0, color: T.recur }}>an old bug</span>
            <span style={{ position: "absolute", left: FIELD.x }}>{`${n(CASE.tests)} tests, none notice`}</span>
            <span style={{ position: "absolute", right: 0, color: T.proven }}>the new test stops it</span>
          </div>
        </div>
      </div>
    ),
    size,
  );
}
