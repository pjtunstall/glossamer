export function importNote(result: {
  texts: number;
  lookups: number;
  contexts: number;
  skipped: { kind: string; id: string; reason: string }[];
}): string {
  let note = `Imported ${result.texts} texts, ${result.lookups} lookups, ${result.contexts} contexts.`;
  if (result.skipped.length > 0) {
    const sample = result.skipped
      .slice(0, 3)
      .map((row) => `${row.kind} ${row.id || "(no id)"} (${row.reason})`)
      .join("; ");
    note = `${note} Skipped ${result.skipped.length}: ${sample}.`;
  }
  return note;
}
