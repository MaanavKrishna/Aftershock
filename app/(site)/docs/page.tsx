import type { Metadata } from "next";
import { DOCS } from "@/lib/docs";
import { DocView } from "@/components/site/DocPage";

export const metadata: Metadata = { title: "Docs", description: "Bring your project’s old bugs back and see what notices. One download, no account and no key.", alternates: { canonical: "/docs" } };

export default function Docs() {
  return <DocView page={DOCS[0]} />;
}
