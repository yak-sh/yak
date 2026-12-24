/** The stage a sandbox tool or a release reports for waking a container:
 * starting it, restoring the files it kept and installing its `yak`, or
 * waiting out a snapshot already underway (workers/yak sandbox.ts
 * `workbench`). A cold container is no part of the command's latency, so the
 * tool's budget leaves it out, and the wake is held to a budget of its own
 * (@yaks/platform/stages). */
export let WOKE = 'wake'

/** The stage a tool reports for the time the compiler's container spent on
 * the app's code once it was up (../container.ts `compiler`): a service of its
 * own, so the tool's budget leaves it out and the compile is held to a budget
 * of its own, `COMPILE` (@yaks/platform/stages). The container's cold start is
 * reported as {@link WOKE}. */
export let COMPILED = 'compiler'

/** The compiler's own Server-Timing entries as the stages a turn part's
 * budget reads: the container's time on the job as {@link COMPILED}, and
 * the rest of the call as {@link WOKE}: its container's cold start, and the
 * wake of the object holding it, which its `call` sees and its container
 * cannot: a cold object's fetch ran 3.7 s longer than its container
 * counted (bug 8afb4151). */
export let compilerStages = (header: string | null): string | null => {
  let ms = (name: string) =>
    Number(
      new RegExp(`(?:^|,\\s*)compiler_${name};dur=([\\d.]+)`).exec(
        header ?? '',
      )?.[1] ?? 0,
    )
  let container = ms('container'), start = ms('start'), call = ms('call')
  if (!container) return null
  let compiled = Math.max(0, container - start)
  let woke = Math.round(call ? Math.max(start, call - compiled) : start)
  return [
    ...woke ? [`${WOKE};dur=${woke}`] : [],
    `${COMPILED};dur=${Math.round(compiled)}`,
  ].join(', ')
}
