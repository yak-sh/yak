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
  '@yaks/embedding': ['embed_texts'],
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

/** The worker that does it. */
export let workers: Config['workers'] = {
  steps: {
    // An app's store embeds its own texts until this worker is live with them.
    plugins: plugins.filter((p) =>
      typeof p == 'string' || !('use' in p) || p.use != '@yaks/embedding'
    ),
  },
}
