import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DrillList } from "@/components/app/drills/DrillList";
import { DrillView } from "@/components/app/drills/DrillView";
import { Main, PageTitle, TopBar } from "@/components/app/TopBar";
import { currentScope } from "@/lib/auth/scope";
import { arrange, headlineOf } from "@/lib/domain/drill";
import { stamp } from "@/lib/format";

export const metadata: Metadata = { title: "Drill" };

export default async function DrillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { scope } = await currentScope();
  const data = await scope.drill(id);
  if (!data) notFound();
  const { drill, repo } = data;
  const { rows } = await scope.drillPage({ repoId: repo.id, limit: 10 });
  const old = rows[0] && rows[0].drill.id !== drill.id;
  return (
    <>
      <TopBar crumbs={[{ label: "Drills", href: "/drills" }, { label: `${repo.name} · ${drill.headSha.slice(0, 7)}` }]} />
      <Main>
        <PageTitle
          eyebrow={`${repo.name} · ${stamp(drill.startedAt)}`}
          title={headlineOf(arrange(data.results, drill.startedAt))}
          sub={`${old ? "There is a newer drill of this repository. " : ""}A drill only covers bugs that were fixed before, so it says nothing about new ones.`}
        />
        <DrillView data={data} aside={<DrillList rows={rows} current={drill.id} />} />
      </Main>
    </>
  );
}
