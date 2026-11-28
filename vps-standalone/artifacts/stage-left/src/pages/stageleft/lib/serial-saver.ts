/**
 * Serialises card writes: at most one request in flight; saves requested while
 * one is running collapse into a single follow-up that reads the *latest*
 * snapshot at send time. Failures are reported, never swallowed.
 */
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export function createSerialSaver<T>(opts: {
  getSnapshot: () => T | null;
  send: (snapshot: T) => Promise<unknown>;
  onStatus?: (status: SaveStatus, error?: unknown) => void;
}) {
  let inFlight: Promise<void> | null = null;
  let queued = false;

  const run = async (): Promise<void> => {
    let sent = false;
    do {
      queued = false;
      const snap = opts.getSnapshot();
      if (snap == null) break;
      opts.onStatus?.('saving');
      try {
        await opts.send(snap);
        sent = true;
      } catch (err) {
        opts.onStatus?.('error', err);
        queued = false;
        throw err;
      }
    } while (queued);
    // Emitted once the queue is drained, even if a queued follow-up found nothing new.
    if (sent) opts.onStatus?.('saved');
  };

  return {
    /** Request a save of the latest snapshot. Resolves when it (or a newer one) lands. */
    save(): Promise<void> {
      if (inFlight) {
        queued = true;
        return inFlight;
      }
      inFlight = run().finally(() => { inFlight = null; });
      return inFlight;
    },
    get busy() { return inFlight !== null; },
  };
}
