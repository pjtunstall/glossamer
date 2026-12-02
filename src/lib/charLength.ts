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
 * UTF-8 byte length — matches Postgres `octet_length()` on UTF-8 databases
 * and `new TextEncoder().encode(value).byteLength`, without allocating.
 */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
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

function previousCodePointIndex(value: string, index: number): number {
  if (index <= 0) return 0;
  const tail = value.charCodeAt(index - 1);
  if (tail >= 0xdc00 && tail <= 0xdfff && index >= 2) {
    const head = value.charCodeAt(index - 2);
    if (head >= 0xd800 && head <= 0xdbff) return index - 2;
  }
  return index - 1;
}

/** UTF-16 index `count` code points after `start`. Stays on a code-point boundary. */
export function indexAfterCodePoints(
  value: string,
  start: number,
  count: number,
): number {
  let index = Math.max(0, Math.min(start, value.length));
  let seen = 0;
  while (index < value.length && seen < count) {
    const codePoint = value.codePointAt(index);
    if (codePoint === undefined) break;
    index += codePoint > 0xffff ? 2 : 1;
    seen += 1;
  }
  return index;
}

/** UTF-16 index `count` code points before `start`. Stays on a code-point boundary. */
export function indexBeforeCodePoints(
  value: string,
  start: number,
  count: number,
): number {
  let index = Math.max(0, Math.min(start, value.length));
  let seen = 0;
  while (index > 0 && seen < count) {
    index = previousCodePointIndex(value, index);
    seen += 1;
  }
  return index;
}
