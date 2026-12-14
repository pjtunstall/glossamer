import { passageHref } from "@/lib/readerPath";
import { isValidId } from "@/lib/validateLimits";
import { redirect } from "next/navigation";

/** `/t/{id}` continues at the first page. */
export const instant = false;

export default async function PassageIndex({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!isValidId(id)) redirect("/");
  redirect(passageHref(id, 1));
}
