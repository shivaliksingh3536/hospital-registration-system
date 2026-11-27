export function createPeriodicReconciler({
  intervalMs,
  reconcile,
  onResult,
  onError,
  timers = globalThis,
}) {
  if (typeof reconcile !== "function")
    throw new TypeError("A reconciliation function is required.");

  let stopped = false;
  let running = false;
  let inFlight = Promise.resolve();
  let stopPromise;

  const run = () => {
    if (stopped || running) return inFlight;
    running = true;
    inFlight = (async () => {
      try {
        const result = await reconcile();
        onResult?.(result);
      } catch (error) {
        onError?.(error);
      } finally {
        running = false;
      }
    })();
    return inFlight;
  };

  const timer = timers.setInterval(() => { void run(); }, intervalMs);
  timer.unref?.();
  void run();

  return function stop() {
    if (!stopPromise) {
      stopped = true;
      timers.clearInterval(timer);
      stopPromise = inFlight.then(() => undefined);
    }
    return stopPromise;
  };
}
