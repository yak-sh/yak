// Work a deploy starts together: what is awaited later, and what must settle
// before the files it made are removed.

/** A promise started now and awaited later: its failure reaches the step that
 * awaits it, rather than ending the process as an unhandled rejection first. */
export let early = <T>(promise: Promise<T>): Promise<T> => {
  promise.catch(() => {})
  return promise
}

/** A prerequisite made, its log saying what making it took. */
export let timed = async <T>(
  name: string,
  make: () => Promise<T>,
): Promise<T> => {
  let started = performance.now()
  let value = await make()
  console.log(
    `${name}: ready in ${((performance.now() - started) / 1000).toFixed(3)}s`,
  )
  return value
}

/** Settle every lane, then throw the first failure. */
export let settled = async <T>(lanes: Promise<T>[]): Promise<T[]> => {
  let done = await Promise.allSettled(lanes)
  for (let result of done) {
    if (result.status == 'rejected') throw result.reason
  }
  return done.map((result) => (result as PromiseFulfilledResult<T>).value)
}

/** Lanes that go on only together. Each says whether its first part is `done`
 * well, its first word standing; `all` answers once every lane has spoken,
 * and only when each did well. */
export let together = (names: string[]): {
  done: (name: string, ok: boolean) => void
  all: Promise<boolean>
} => {
  let lanes = new Map(
    names.map((name) => [name, Promise.withResolvers<boolean>()]),
  )
  return {
    done: (name, ok) => lanes.get(name)!.resolve(ok),
    all: Promise.all([...lanes.values()].map((lane) => lane.promise))
      .then((oks) => oks.every(Boolean)),
  }
}

/** What a door's bundles and uploads read, being made. */
export type Ready = {
  /** The installed packages, Wrangler among them. */
  dependencies: Promise<unknown>
  /** What the main Worker's bundle reads. */
  main: Promise<unknown>
  /** What a sibling's bundle and digest read. */
  sibling: (config: string) => Promise<unknown>
  /** Everything an upload carries. */
  all: Promise<unknown>
}

/** Independent prerequisites start together. A bundle waits for the files it
 * reads; writes wait for `all`, which settles every lane even when one
 * fails. */
export let readiness = <K extends string>(
  make: Record<K, () => Promise<unknown>>,
): Record<K, Promise<unknown>> & { all: Promise<unknown> } => {
  let lanes = Object.fromEntries(
    Object.entries<() => Promise<unknown>>(make).map(([name, f]) => [
      name,
      Promise.resolve().then(f),
    ]),
  ) as Record<K, Promise<unknown>>
  return {
    ...lanes,
    all: early(settled(Object.values<Promise<unknown>>(lanes))),
  }
}

/** Prepare a disposable artifact while the read-only guard runs. Uploads may
 * begin once readiness and the guard permit them; their preparation can await
 * the artifact. Settle every lane before removing it, including refused or
 * failed guards, so no bundle process or temporary output outlives this door. */
export let preflight = async <T extends { remove: () => void }>(
  ready: () => Promise<unknown>,
  inspect: () => Promise<boolean>,
  prepare: () => Promise<T>,
  upload: (prepared: Promise<T>) => Promise<number>,
  writable: () => Promise<unknown> = () => Promise.resolve(),
): Promise<number> => {
  let readied = Promise.resolve().then(ready)
  let prepared = readied.then(prepare)
  let uploaded = Promise.allSettled([
    readied,
    Promise.resolve().then(inspect),
    Promise.resolve().then(writable),
  ])
    .then(([ready, allowed, writable]) => {
      if (ready.status == 'rejected') throw ready.reason
      if (allowed.status == 'rejected') throw allowed.reason
      if (writable.status == 'rejected') throw writable.reason
      return allowed.value ? upload(prepared) : 0
    })
  let [made, sent] = await Promise.allSettled([prepared, uploaded])
  try {
    if (made.status == 'rejected') throw made.reason
    if (sent.status == 'rejected') throw sent.reason
    return sent.value
  } finally {
    if (made.status == 'fulfilled') made.value.remove()
  }
}
