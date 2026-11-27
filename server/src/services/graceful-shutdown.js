export function createGracefulShutdown({ closeServer, stopWorkers = [], disconnect }) {
  let shutdownPromise;
  return function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      const failures = [];
      try {
        await closeServer?.();
      } catch (error) {
        failures.push(error);
      }

      const workerResults = await Promise.allSettled(
        stopWorkers.map((stop) => Promise.resolve().then(stop)),
      );
      for (const result of workerResults)
        if (result.status === "rejected") failures.push(result.reason);

      try {
        await disconnect?.();
      } catch (error) {
        failures.push(error);
      }

      if (failures.length)
        throw new AggregateError(failures, "One or more graceful shutdown steps failed.");
    })();
    return shutdownPromise;
  };
}
