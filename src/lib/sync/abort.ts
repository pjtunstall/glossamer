/** Thrown when a sync must stop because logout, clear, or a user change moved on. */
export class SyncAborted extends Error {
  constructor() {
    super("Sync aborted");
    this.name = "SyncAborted";
  }
}
