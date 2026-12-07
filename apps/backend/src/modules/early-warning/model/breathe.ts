const EVERY = 200;

/** Lets the API answer other requests once every `EVERY` iterations of a long loop. */
export async function breathe(iteration: number): Promise<void> {
  if (iteration % EVERY === 0) await new Promise((resolve) => setImmediate(resolve));
}
