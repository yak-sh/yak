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

/** The stage a release reports for the time the copy model took to
 * translate an app's words into the languages it offers (workers/yak
 * copy-files.ts `asking`): a model's time, which a deploy of changed words
 * waits on, about 2.2 s of an 11.5 s app_deploy in December 2026 (bug
 * ba8e874b), and a second request when a translation runs too wide for a
 * phone. The tool's budget leaves it out and holds only what yaks.app spent
 * around it. */
export let TRANSLATED = 'copy_model'

// The compiler's own stages, which it reads out of its answer.
export { COMPILED, compilerStages, WOKE } from '@yaks/esbuild/stages'
