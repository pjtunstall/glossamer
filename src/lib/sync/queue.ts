let tail: Promise<void> = Promise.resolve();

/** Run account work one task at a time: sync, deletes, sign-out, clear, import. */
export function enqueueAccountWork<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task, task);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
