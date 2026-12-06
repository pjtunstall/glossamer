"use client";

type StorageBannerProps = {
  note: string;
  onDismiss: () => void;
};

export function StorageBanner({ note, onDismiss }: StorageBannerProps) {
  return (
    <p className="storage-banner" role="status">
      {note}{" "}
      <button type="button" className="btn btn--quiet" onClick={onDismiss}>
        Dismiss
      </button>
    </p>
  );
}
