// The conversation steps, tools and other work of a space's Operator, and the
// worker that runs them (@yaks/host `workers`). Their code is the Operator's
// own, so the worker's host runs each over the store's door
// (@yaks/operator/operator-remote).
import type { Config, Plug } from '@yaks/host/config'

/** The effects it has run, by the plugin that declares them. */
export let relayed: Record<string, string[]> = {
  '@yaks/openrouter': ['model_prices_seed', 'model_prices_refresh'],
  '@yaks/operator': [
    'app_decision_answer',
    'draft_merge',
    'operator_alert',
    'operator_alert_answered',
    'operator_alert_read',
    'operator_approval_answer',
    'operator_approval_ask_answer',
    'operator_approval_outcome',
    'operator_arrive',
    'operator_deliver',
    'operator_escalation_take',
    'operator_event_tell',
    'operator_handoff_reply',
    'operator_handoff_send',
    'operator_line_point',
    'operator_machine_stop',
    'operator_machine_tell',
    'operator_named',
    'operator_watch_tell',
  ],
  '@yaks/session': [
    'session_brief_failed',
    'session_comment',
    'session_help',
    'session_input',
    'session_knock',
    'session_recover',
    'session_release',
    'session_result',
    'session_resume',
    'session_run',
    'session_start',
    'session_texted',
    'session_title',
    'session_tool',
    'session_wake',
    'session_watch',
    'session_woken',
    'spend_check',
  ],
  '@yaks/wake': ['wake_run'],
  '@yaks/tools': ['call_ready', 'call_woken'],
  '@yaks/trial': ['round_run'],
  '@yaks/process': ['stack_look'],
  '@yaks/spend': ['tally_days'],
  '@yaks/phone': ['text_post'],
}

/** Those never asked of a host twice: run again, each could tell a person the
 * same thing a second time. */
export let once = ['operator_alert', 'operator_deliver']

/** Those nobody waits on, by the plugin that declares them: a store may leave
 * it these and keep its conversations' steps. `round_run` is not among them: cut
 * off, it pays again for the calls it had going. */
export let unwaited: Record<string, string[]> = {
  '@yaks/openrouter': relayed['@yaks/openrouter'],
  '@yaks/operator': [
    'operator_alert_answered',
    'operator_alert_read',
    'operator_line_point',
    'operator_named',
  ],
  '@yaks/session': ['session_brief_failed'],
  '@yaks/spend': ['tally_days'],
}

let running = (effects: Record<string, string[]>): Plug[] =>
  Object.entries(effects).map(([use, words]) => ({
    use,
    facets: ['vocab', 'effects'],
    words,
  }))

/** The plugins whose effects it runs, as an Operator's store composes them. */
export let plugins: Plug[] = running(relayed)

/** What it has the code of. It deploys, and is seen to run, before a store
 * leaves any of these to it. */
export let able: NonNullable<Config['workers']> = {
  model: { realtime: true, plugins },
}

/** The same worker, left only what nobody waits on. */
export let quiet: NonNullable<Config['workers']> = {
  model: { plugins: running(unwaited) },
}
