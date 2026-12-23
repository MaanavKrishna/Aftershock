import type { Metadata } from "next";
import { DrillList } from "@/components/app/drills/DrillList";
import { DrillView } from "@/components/app/drills/DrillView";
import { DRILL_TIME, FirstDrill } from "@/components/app/drills/FirstDrill";
import { FilterChips } from "@/components/app/bits";
import { Pager, testLimit } from "@/components/app/Pager";
import { Main, PageTitle, TopBar } from "@/components/app/TopBar";
import { Card, CardBody, CardHead } from "@/components/ui/Card";
import { currentScope } from "@/lib/auth/scope";
import { arrange, headlineOf } from "@/lib/domain/drill";
import { timeAgo } from "@/lib/format";

export const metadata: Metadata = { title: "Drills" };

/** The newest drill in full, with the others beside it. */
export default async function Drills({ searchParams }: { searchParams: Promise<{ repo?: string; cursor?: string; limit?: string }> }) {
  const { repo: name, cursor, limit } = await searchParams;
  const { scope } = await currentScope();
  const repos = await scope.drilledRepos();
  const picked = repos.find((r) => r.name === name);
  const [newest, { rows, nextCursor }] = await Promise.all([scope.drillPage({ repoId: picked?.id, limit: 1 }), scope.drillPage({ repoId: picked?.id, cursor, limit: testLimit(limit) ?? 10 })]);
  const data = newest.rows[0] ? await scope.drill(newest.rows[0].drill.id) : null;
  return (
    <>
      <TopBar title="Drills" />
      <Main>
        <PageTitle title="What notices when an old bug comes back?" sub="A drill undoes your past bug fixes in today’s code, one at a time, and records what notices. It only covers bugs that were fixed before, so it says nothing about new ones." />
        {data ? (
          <>
            {repos.length > 1 && <FilterChips label="Repository" items={[{ href: "/drills", label: "Newest", active: !picked }, ...repos.map((r) => ({ href: `/drills?repo=${encodeURIComponent(r.name)}`, label: r.name, active: picked?.id === r.id }))]} />}
            <div className="-mb-2 mt-2 flex flex-col gap-1">
              <h2 className="m-0 text-balance text-title-2 font-semibold text-fg">{headlineOf(arrange(data.results, data.drill.startedAt))}</h2>
              <p className="m-0 text-callout text-fg-3">
                Newest drill of {data.repo.name}, at <span className="font-mono">{data.drill.headSha.slice(0, 7)}</span> · {timeAgo(data.drill.startedAt)}
              </p>
            </div>
            <DrillView data={data} aside={<DrillList rows={rows} current={data.drill.id} footer={cursor || nextCursor ? <Pager path="/drills" params={{ repo: picked?.name, limit }} cursor={cursor} nextCursor={nextCursor} label="Drill pages" /> : undefined} />} />
          </>
        ) : (
          <Card className="w-full max-w-3xl">
            <CardHead sub={`It runs on your machine, in Docker, and needs a full clone but no AI key. ${DRILL_TIME}`}>Run your first drill</CardHead>
            <CardBody className="flex flex-col gap-5">
              <FirstDrill url={(process.env.APP_URL || "http://127.0.0.1:3000").replace(/\/$/, "")} />
              <p className="m-0 text-callout text-fg-3">Uploading sends commit ids, titles, dates, pull request numbers, file paths, test names and counts. Your code and what your tests print stay on your machine.</p>
            </CardBody>
          </Card>
        )}
      </Main>
    </>
  );
}
