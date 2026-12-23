/** Report completed short-lived commands that took over a second. The name
 * comes from the tool declaration, never the command's argument values. */
export let slow = async <T>(
  name: string,
  run: () => Promise<T>,
  tell: (name: string, ms: number) => Promise<void>,
  elapsed = () => performance.now(),
): Promise<T> => {
  try {
    return await run()
  } finally {
    let ms = elapsed()
    if (ms > 1000) {
      try {
        await tell(name, ms)
      } catch { /* A report must not replace the command's answer or error. */ }
    }
  }
}
