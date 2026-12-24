/** The stage a tool reports for the time it idled because its caller asked
 * it to, such as an app_preview's `wait`s or a result_wait's wait on the run
 * it picks up: part of the call's time, and none of its latency, so its
 * budget does not count it. */
export let WAITED = 'waited'

/** The stage a tool reports for the time a browser spent loading the pages
 * it was asked to drive: a code_mode script's run beside its nested calls,
 * and app_preview's load of the app's page. The page's load is the app's
 * time, not the tool's, so its budget does not count it. */
export let BROWSED = 'browser'

/** The stage a sandbox tool reports for waking its container: starting it,
 * restoring the files it kept and installing its `yak`, or waiting out a
 * snapshot already underway (workers/yak sandbox.ts `workbench`). A cold container is no part of the
 * command's latency, so the tool's budget leaves it out, and the wake is held
 * to a budget of its own, {@link WAKE}. */
export let WOKE = 'wake'

/** The stage a release reports for the time the copy model took to
 * translate an app's words into the languages it offers (workers/yak
 * copy-files.ts `asking`): a model's time, which a deploy of changed words
 * waits on, about 2.2 s of an 11.5 s app_deploy in December 2026 (bug
 * ba8e874b), and a second request when a translation runs too wide for a
 * phone. The tool's budget leaves it out and holds only what yaks.app spent
 * around it. */
export let TRANSLATED = 'copy_model'

/** The stage a tool reports for the time the compiler's container spent on
 * the app's code once it was up (@yaks/esbuild/container `compiler`): a
 * service of its own, so the tool's budget leaves it out and the compile is
 * held to a budget of its own, {@link COMPILE}. The container's cold start
 * is reported as {@link WOKE}. */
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
