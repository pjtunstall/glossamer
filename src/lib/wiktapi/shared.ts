export const WIKTAPI_USER_AGENT =
  "Glossamer/0.1 (+https://github.com/pjtunstall/glossamer)";

export class WiktapiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "WiktapiError";
    this.status = status;
  }
}

export function wiktapiBaseUrl(): string {
  const url = process.env.WIKTAPI_BASE_URL?.replace(/\/$/, "");
  if (!url) {
    throw new WiktapiError("WIKTAPI_BASE_URL is not configured", 500);
  }
  return url;
}
