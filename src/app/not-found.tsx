import { BrandMark } from "@/components/BrandMark";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

/** Nonce CSP is applied per request, so this route cannot be prerendered. */
export const instant = false;

export const metadata: Metadata = {
  title: "Page not found",
};

export default async function NotFound() {
  await connection();
  return (
    <main className="not-found">
      <p className="brand">
        <BrandMark className="brand__mark" />
        <span>Glossamer</span>
      </p>
      <h1>Page not found</h1>
      <p>That address is not part of Glossamer.</p>
      <Link href="/" className="btn btn--primary">
        Back to the reader
      </Link>
    </main>
  );
}
