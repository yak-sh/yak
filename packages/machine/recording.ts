// What graph work each call or process is held up by, so a caller that gives up
// can tell a slow graph from a machine that stopped answering.

/** Notes of the graph work under way, by the call or process it is for. */
export let recordings = (): {
  /** the work `id` waits on now, in words (`Workspace.recording`) */
  recording: (id: string) => string | undefined
  /** run `work`, noted as `words` for `id` until it settles */
  during: <T>(
    id: string,
    words: string,
    work: () => T | Promise<T>,
  ) => Promise<T>
} => {
  let waits = new Map<string, string>()
  return {
    recording: (id) => waits.get(id),
    during: async (id, words, work) => {
      waits.set(id, words)
      try {
        return await work()
      } finally {
        waits.delete(id)
      }
    },
  }
}
