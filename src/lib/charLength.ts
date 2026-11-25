/**
 * Unicode code-point length — matches Postgres `char_length()`.
 *
 * JS strings are UTF-16: `"🙂".length === 2` (surrogate pair), while a `for…of`
 * loop yields one iteration per code point. Everyday Chinese/CJK in the BMP
 * is still one unit either way.
 */
export function charLength(value: string): number {
  let n = 0;
  for (const _ of value) n += 1;
  return n;
}

/**
 * Truncate to at most `max` Unicode code points (never splits a surrogate pair).
 */
export function truncateChars(value: string, max: number): string {
  if (max <= 0) return "";
  let n = 0;
  let end = 0;
  for (const ch of value) {
    if (n >= max) break;
    n += 1;
    end += ch.length;
  }
  return end >= value.length ? value : value.slice(0, end);
}
