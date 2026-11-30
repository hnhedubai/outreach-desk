// Minimal in-process async mutex — serializes an async critical section so concurrent requests
// cannot both read the daily credit balance and then spend (the budget race). Render runs the app
// as a single Node process, so an in-process lock fully closes the race for that deployment.
// (A multi-process deployment would need a DB-level atomic reserve instead — noted, not assumed.)
export function createMutex() {
  let chain = Promise.resolve();
  return {
    run(fn) {
      const result = chain.then(() => fn(), () => fn()); // run even if the previous task rejected
      chain = result.then(() => undefined, () => undefined); // never poison the chain
      return result;
    },
  };
}
