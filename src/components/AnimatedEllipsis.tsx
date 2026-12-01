type AnimatedEllipsisProps = {
  /** Full waiting phrase, including its trailing ellipsis. */
  text: string;
};

/**
 * A waiting phrase whose trailing dots step from one to three and repeat.
 * The accessible name stays the original phrase. Reduced motion shows a
 * steady ellipsis.
 */
export function AnimatedEllipsis({ text }: AnimatedEllipsisProps) {
  const stem = text.endsWith("…") ? text.slice(0, -1) : text;
  const splitAt = stem.lastIndexOf(" ");
  const lead = splitAt === -1 ? "" : stem.slice(0, splitAt + 1);
  const tail = splitAt === -1 ? stem : stem.slice(splitAt + 1);

  return (
    <>
      {lead}
      <span className="wait-phrase__tail">
        {[
          tail,
          <span key="spoken" className="visually-hidden">…</span>,
          <span key="dots" className="wait-ellipsis" aria-hidden="true">
            <span>.</span><span>.</span><span>.</span>
          </span>,
        ]}
      </span>
    </>
  );
}
