// These session commands can wait for work rather than doing it themselves.
let waiting = (name: string, args: Record<string, unknown>): boolean => {
  switch (name) {
    case 'session_listen':
    case 'session_wait':
      return true
    case 'session_peek':
      return args.follow === true
    case 'session_spawn':
      return args.wait === true
    case 'session_new':
    case 'session_send':
      return args.wait !== false
    default:
      return false
  }
}

/** Report completed short-lived commands that took over a second. The name
 * comes from the tool declaration, never the command's argument values. The
 * clock is read before and after the command, so a command's time is its own,
 * not the time since the process started. */
export let slow = async <T>(
  name: string,
  args: Record<string, unknown>,
  run: () => Promise<T>,
  tell: (name: string, ms: number) => Promise<void>,
  clock: () => number = () => performance.now(),
): Promise<T> => {
  if (waiting(name, args)) return run()
  let started = clock()
  try {
    return await run()
  } finally {
    let ms = clock() - started
    if (ms > 1000) {
      try {
        await tell(name, ms)
      } catch { /* A report must not replace the command's answer or error. */ }
    }
  }
}
