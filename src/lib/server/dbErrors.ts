import {
  contextsCapMessage,
  dbConstraintMessage,
  lookupsCapMessage,
  textsQuotaMessage,
  type LimitFailure,
} from "@/lib/limitMessages";

/** Map a Postgres / driver error to a user-facing limit failure when possible. */
export function limitFailureFromDbError(error: unknown): LimitFailure | null {
  const message =
    error && typeof error === "object" && "message" in error
      ? String((error as { message: unknown }).message)
      : String(error ?? "");
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: unknown }).code)
      : "";
  const hint =
    error && typeof error === "object" && "hint" in error
      ? String((error as { hint: unknown }).hint)
      : "";

  if (
    message.includes("TEXTS_QUOTA_EXCEEDED") ||
    hint.includes("exceed 20 MB")
  ) {
    return { code: "texts_quota", message: textsQuotaMessage() };
  }
  if (
    message.includes("LOOKUPS_CAP_EXCEEDED") ||
    hint.includes("Lookup history is full")
  ) {
    return { code: "lookups_cap", message: lookupsCapMessage() };
  }
  if (
    message.includes("CONTEXTS_CAP_EXCEEDED") ||
    hint.includes("Context sentences are full")
  ) {
    return { code: "contexts_cap", message: contextsCapMessage() };
  }

  // 23514 = check_violation
  if (code === "23514" || /check constraint/i.test(message)) {
    if (/content_len|text_too_long|texts_content/i.test(message)) {
      return {
        code: "text_too_long",
        message: "That text is too long to save.",
      };
    }
    return { code: "db_constraint", message: dbConstraintMessage() };
  }

  return null;
}
