import { LegalNotice } from "@/components/shell/ReaderNotices";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Legal · Glossamer",
};

export const instant = false;

export default function LegalPage() {
  return <LegalNotice />;
}
