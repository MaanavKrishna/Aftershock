import { createHash } from "node:crypto";

/** Identifies a test's content, ignoring line endings and trailing blank lines. */
export function testHash(code: string): string {
  return createHash("sha256").update(code.replace(/\r\n/g, "\n").trimEnd()).digest("hex");
}
