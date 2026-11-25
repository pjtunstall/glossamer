export class RequestBodyError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "RequestBodyError";
    this.status = status;
  }
}

function declaredLength(header: string | null): number | null {
  if (!header) return null;
  const value = Number(header);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

/** Parse a JSON body, refusing anything larger than `maxBytes`. */
export async function readJsonLimited(
  request: Request,
  maxBytes: number,
): Promise<unknown> {
  const declared = declaredLength(request.headers.get("content-length"));
  if (declared !== null && declared > maxBytes) {
    await request.body?.cancel();
    throw new RequestBodyError("Request body is too large.", 413);
  }

  const body = request.body;
  if (!body) throw new RequestBodyError("Invalid JSON", 400);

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
        throw new RequestBodyError("Request body is too large.", 413);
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

  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError("Invalid JSON", 400);
  }
}
