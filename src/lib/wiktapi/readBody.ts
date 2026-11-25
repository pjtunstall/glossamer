import { WiktapiError } from "./shared";

function contentLength(header: string | null): number | null {
  if (!header) return null;
  const value = Number(header);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

async function readAtMost(response: Response, maxBytes: number): Promise<Uint8Array> {
  const body = response.body;
  if (!body) return new Uint8Array();

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        throw new WiktapiError("Wiktapi response was too large", 502);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Buffer a JSON body, refusing a declared or actual size over `maxBytes`. */
export async function readCappedJson(
  response: Response,
  maxBytes: number,
): Promise<unknown> {
  const declared = contentLength(response.headers.get("content-length"));
  if (declared !== null && declared > maxBytes) {
    await response.body?.cancel();
    throw new WiktapiError("Wiktapi response was too large", 502);
  }

  let bytes: Uint8Array;
  try {
    bytes = await readAtMost(response, maxBytes);
  } catch (error) {
    if (error instanceof WiktapiError) throw error;
    throw new WiktapiError("Failed to read Wiktapi response", 502);
  }

  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    if (error instanceof WiktapiError) throw error;
    throw new WiktapiError("Unexpected Wiktapi response shape", 502);
  }
}
