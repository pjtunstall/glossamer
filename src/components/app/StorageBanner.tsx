"use client";

type StorageBannerProps = {
  note: string;
  retry: boolean;
  onRetry: () => void;
  onDismiss: () => void;
};

export function StorageBanner({
  note,
  retry,
  onRetry,
  onDismiss,
}: StorageBannerProps) {
  return (
    <p className="storage-banner" role="status">
      {note}{" "}
      {retry ? (
        <button type="button" className="btn btn--quiet" onClick={onRetry}>
          Try again
        </button>
      ) : (
        <button type="button" className="btn btn--quiet" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </p>
  );
}
