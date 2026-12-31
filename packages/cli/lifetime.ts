import * as disk from '@yaks/file/io'
// A worker serves an existing file, never an unlinked SQLite connection. A
// fallback also belongs to the web that requested it; managed workers do not.

/** Capture the file identity before opening SQLite, so a removed graph cannot
 * be silently recreated, and a replacement at the same path is a new graph.
 * A `tether` is a stream its starter holds open and never writes: its end,
 * however the starter ended, ends the worker's reason to serve. A worker's
 * `ready` file ({@link superseded}) ends it once a newer one of its role is
 * ready. Answers a look at why the worker is to end, undefined while it is
 * not: it exits 0 then, so what it says is the only record of the reason. */
export let lifetime = async (
  path: string,
  tether?: ReadableStream<Uint8Array>,
  ready?: string,
) => {
  let replaced = ready ? superseded(ready) : () => Promise.resolve(undefined)
  let original = path == ':memory:' ? undefined : await disk.stat(path)
  let cut = false
  let end = () => void (cut = true)
  tether?.pipeTo(new WritableStream()).then(end, end)
  return async (): Promise<string | undefined> => {
    if (cut) return 'its starter ended'
    let newer = await replaced()
    if (newer) return newer
    try {
      if (original) {
        let current = await disk.stat(path)
        if (current.dev != original.dev || current.ino != original.ino) {
          return `${path} was replaced`
        }
      }
    } catch (error) {
      if (error instanceof disk.errors.NotFound) return `${path} was removed`
      throw error
    }
  }
}

// `<dir>/<role>-<instance>.ready` (./restart.ts `readyFile`). The service
// template's default instance is boot, and handovers mint UUIDs.
let INSTANCE =
  /^(.+)-(?:boot|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.ready$/

/**
 * Which instance of the same role became ready after this one, said as a reason
 * to leave: its replacement, which it leaves to. Undefined while there is none.
 * The handover's own process stops the old instances once its replacements are
 * ready, but a handover that dies between the two (killed with the box out of
 * memory, T-1463) left two of every role running, each starting agents. So the
 * old one leaves on its own.
 */
export let superseded = (
  ready: string,
): () => Promise<string | undefined> => {
  let at = ready.lastIndexOf('/')
  let dir = ready.slice(0, at)
  let own = ready.slice(at + 1)
  let role = INSTANCE.exec(own)?.[1]
  let mtime = (path: string) =>
    disk.stat(path).then((s) => s.mtime?.getTime(), () => undefined)
  return async () => {
    let mine = role && await mtime(ready)
    if (!mine) return
    for await (let file of disk.readDir(dir)) {
      // Its own file, met while it is being written, would read as newer.
      if (file.name == own || INSTANCE.exec(file.name)?.[1] != role) continue
      let theirs = await mtime(`${dir}/${file.name}`)
      if (theirs && theirs > mine) {
        return `${file.name} became ready ${theirs - mine} ms after ${own}`
      }
    }
  }
}

/**
 * Call `stop`, with the reason, once an instance of the same role as `ready`
 * becomes ready after it ({@link superseded}), checking every `every`
 * milliseconds. A web leaves this way, as a worker does through
 * {@link lifetime}: the peer a unit's stop hook warmed (./restart.ts
 * `beforeStop`) gives way once the unit it covered comes back from an in-place
 * restart. Answers the function that stops watching.
 */
export let leaving = (
  ready: string,
  stop: (why: string) => unknown,
  every = 1000,
  report: (error: unknown) => void = console.error,
): () => void => {
  let replaced = superseded(ready)
  let left = false
  let timer = setInterval(() => {
    void replaced().then((why) => {
      if (!why || left) return
      left = true
      clearInterval(timer)
      stop(why)
    }, report)
  }, every)
  return () => clearInterval(timer)
}
