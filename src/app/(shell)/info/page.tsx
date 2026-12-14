import { InfoNotice } from "@/components/shell/ReaderNotices";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About · Glossamer",
};

export const instant = false;

export default function InfoPage() {
  return <InfoNotice />;
}
