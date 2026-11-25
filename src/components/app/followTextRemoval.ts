export type TextRemovalFollowUp =
  | { kind: "unchanged" }
  | { kind: "cleared" }
  | { kind: "opened"; id: string };

/**
 * What the reader should show after a delete, given the rows still in the
 * database. `rows` is the library order (`created_at`). The open text moves
 * only when it is the row that was removed and that row is gone.
 */
export function followTextRemoval(
  rows: readonly { id: string }[],
  removedId: string,
  currentId: string | null,
): TextRemovalFollowUp {
  if (currentId !== removedId) return { kind: "unchanged" };
  if (rows.some((row) => row.id === removedId)) return { kind: "unchanged" };
  if (rows.length === 0) return { kind: "cleared" };
  return { kind: "opened", id: rows[rows.length - 1]!.id };
}
