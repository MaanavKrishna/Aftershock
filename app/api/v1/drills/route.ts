import { NextResponse, type NextRequest } from "next/server";
import { apiWriteWorkspace } from "@/lib/auth/api";
import { scoped } from "@/lib/db/queries/scope";
import { uploadSchema } from "@/lib/drill/upload";
import { limited } from "@/lib/http/rateLimit";

/** A drill of 200 fixes with long names is well under this. */
const MAX_BODY = 1024 * 1024;
const problem = (error: string, status: number) => NextResponse.json({ error }, { status });

/** What `aftershock drill --upload` and `aftershock close --upload` found. It holds no code and no test output. */
export async function POST(req: NextRequest) {
  const tooMany = limited(req, "api");
  if (tooMany) return tooMany;
  const ws = await apiWriteWorkspace(req);
  if (typeof ws !== "string") return ws;
  const tooLarge = "This is larger than any drill should be (1 MB)";
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return problem(tooLarge, 413);
  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BODY) return problem(tooLarge, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return problem("The body isn't JSON", 400);
  }
  const parsed = uploadSchema.safeParse(body);
  if (!parsed.success) return problem(`${parsed.error.issues[0].path.join(".") || "body"}: ${parsed.error.issues[0].message}`, 422);
  const d = parsed.data;
  const scope = scoped(ws);
  const repo = await scope.repoByFullName(d.repository);
  if (!repo) return problem(`${d.repository} isn't in this workspace. Install the GitHub App on it, or use a token from the workspace that has it.`, 404);
  if (d.kind === "close") return NextResponse.json(await scope.recordClosed(repo.id, d.results));
  const saved = await scope.recordDrill(repo.id, d);
  if (!saved) return problem(`${d.repository} was just removed from this workspace.`, 404);
  return NextResponse.json({ ...saved, url: `${(process.env.APP_URL || req.nextUrl.origin).replace(/\/$/, "")}/drills/${saved.id}` }, { status: saved.duplicate ? 200 : 201 });
}
