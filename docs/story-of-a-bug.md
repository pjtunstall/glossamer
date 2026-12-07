# Story of a Bug

- [Background](#background)
- [The bug](#the-bug)
- [The fix](#the-fix)
- [In short](#in-short)

This is an account of an interesting bug and how it was fixed. An agent found the bug while implementing an additional security feature, namely: to make export and, in particular, import require a recent session.

## Background

Import (and wipe, export, close account) now requires a recently created session. If yours is stale, you're sent to sign in again. Before leaving, the app stores the pending action in sessionStorage, and for an import it also stashes your chosen file in IndexedDB. When you return, a "resume" effect picks the action back up and performs it.

## The bug

After sign-in, the resume effect cleared the pending-action string (so the action couldn't run twice) and scheduled a microtask to do the work. For an import, that microtask was what actually read the file from IndexedDB. The effect also contains clean-up logic: if there's no pending import, delete the IndexedDB database, so abandoned files don't linger.

That created a race. If the shell component mounted a second time before the microtask had read the file, the new mount would have a fresh resumeHandledRef (starting false) and see an already-cleared string. It would conclude there was no pending import and delete the database. The file would then be gone before it had been read, so resumeImport would have nothing to send and the import would silently fail.

Could this have actually happened? It's true that development mode re-runs effects, but that case is guarded by the ref, so the real trigger would have to be some remount that creates a new component instance. No such case was found in the code, as it existed, so the issue was rather that this possibility presented a footgun.

## The fix

The effect now starts the IndexedDB read immediately, while the string still says "import" and before clearing it. The resulting promise is stored in a module-level variable, which survives component remounts. The delete-the-database clean-up now only runs if no read has been started. Any later mount sees the module variable and leaves the file alone. resumeImport then awaits that promise, deletes the database once the read has finished, and sends the file.

## In short

The file was being read too late, after the signal saying "an import is pending" had potentially been erased. The fix reads it early and keeps the in-flight read somewhere a remount can't reset.
