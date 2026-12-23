import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RepoReader } from "@/lib/drill/repo";
import { drill, type DrillOptions, type OpenWorkspace } from "@/lib/drill/run";

export type Files = Record<string, string | null | Buffer | { link: string } | { run: string }>;
/** A repository with these commits, in order. Null removes a file or folder; `run` is a file that can be executed. */
export function history(...commits: [string, Files][]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-drill-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.email=f@example.invalid", "-c", "user.name=F", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  for (const [message, files] of commits) {
    for (const [f, c] of Object.entries(files)) {
      const at = path.join(dir, f);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.rmSync(at, { recursive: true, force: true });
      if (c === null) continue;
      if (typeof c === "string" || Buffer.isBuffer(c)) fs.writeFileSync(at, c);
      else if ("link" in c) fs.symlinkSync(c.link, at);
      else fs.writeFileSync(at, c.run, { mode: 0o755 });
    }
    git("add", "-A");
    git("commit", "-qm", message);
  }
  return { dir, git, head: git("rev-parse", "HEAD") };
}

export const CART = (clamp: boolean, tax = false) => `def total(subtotal, coupon):\n    t = subtotal - coupon\n${clamp ? "    if t < 0:\n        return 0\n" : ""}    return t\n\n\ndef items(n):\n    return [1] * n\n\n\ndef tax(x):\n    return x * ${tax ? "0.2" : "2"}\n`;
export const T_CLAMP = "from shop.cart import total\n\n\ndef test_never_negative():\n    assert total(1, 5) == 0\n";
const T_ITEMS = "from shop.cart import items\n\n\ndef test_items():\n    assert len(items(2)) == 2\n";

export const run = (h: { dir: string; head: string }, open?: OpenWorkspace, more: Partial<DrillOptions> = {}) => drill({ dir: h.dir, name: "shop", repo: new RepoReader(h.dir), head: h.head, recipe: { framework: "pytest", install: "true", language: "Python" }, limit: 20, parallel: 1, say: () => undefined, open, ...more });
export const base: Files = { "requirements.txt": "", "shop/__init__.py": "", "shop/cart.py": CART(false), "tests/test_items.py": T_ITEMS };
