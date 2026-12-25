// The builders, stored steps, model turns, face work, recorded calls and
// operations of an app's store, and the worker that runs them (@yaks/host
// `workers`). Their code reads the app's own words, so the worker's host runs
// each over the store's door (@yaks/directory/relay).
import type { Config, Plug } from '@yaks/host/config'

/** The effects it has run, by the plugin that declares them. */
export let relayed: Record<string, string[]> = {
  '@yaks/builders': [
    'builder_install',
    'builder_open',
    'builder_edit',
    'builder_ring',
    'builder_answer',
    'builder_model_answer',
    'builder_shell_cut',
  ],
  '@yaks/workflow': ['step_run', 'step_fire', 'work_review_send'],
  '@yaks/session': [
    'session_input',
    'session_run',
    'session_resume',
    'session_result',
  ],
  'yak/models': ['models_install'],
  '@yaks/face': [
    'face_scan_work',
    'face_embed_work',
    'face_index_work',
    'face_index_expand',
  ],
  '@yaks/tools': ['call_ready', 'call_woken'],
  '@yaks/machine': ['shell', 'wait', 'stop', 'read', 'write'],
  '@yaks/egress': ['fetch'],
}

/** The plugins whose effects it runs, as an app's store composes them. */
export let plugins: Plug[] = Object.entries(relayed).map(([use, words]) => ({
  use,
  facets: ['vocab', 'effects'],
  words,
}))

/** What it has the code of. A store deploys first, so an effect is here, live,
 * before a store leaves it to this worker. */
export let able: Config['workers'] = { steps: { plugins } }

/** The worker that does it, but for `step_fire`: run there, a step whose wake
 * fired wrote nothing, so a store runs its own until that is fixed (T-10914). */
export let workers: Config['workers'] = {
  steps: {
    plugins: plugins.map((p) =>
      typeof p != 'string' && p.use == '@yaks/workflow'
        ? { ...p, words: p.words?.filter((word) => word != 'step_fire') }
        : p
    ),
  },
}
