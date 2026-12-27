// Where one hosted call's private objects are kept. A call's folder is under
// its app's, so erasing the app is erasing one prefix, and a call's artifacts
// are its own, never shared with another call.
import type { Inference } from './mod.ts'

/** Every hosted call an app made, in the private receipts bucket. */
/// callsPrefix('a1') -> 'inference/apps/a1/'
export let callsPrefix = (app: string): string => `inference/apps/${app}/`

/** The app a private object belongs to, from its key. */
/// callsApp('inference/apps/a1/yak-model-v8/c1/media') -> 'a1'
/// callsApp('inference/yak-model-v7/c1/media') -> undefined
export let callsApp = (key: string): string | undefined =>
  /^inference\/apps\/([\w-]+)\//.exec(key)?.[1]

/** One call's identity and its request and receipt keys. */
export let identity = (
  app: string,
  call: string,
  executor: string,
): Inference => {
  let root = `${callsPrefix(app)}${executor}/${call}/`
  return {
    call,
    executor,
    request: root + 'request',
    receipt: root + 'receipt',
  }
}

/** The folder holding everything a call keeps. */
export let callRoot = (job: Pick<Inference, 'request'>): string =>
  job.request.slice(0, -'request'.length)

/** Where a call's artifacts are, by address. */
export let artifactsPrefix = (job: Pick<Inference, 'request'>): string =>
  callsApp(job.request) ? callRoot(job) + 'artifacts/' : 'artifacts/'

// The keys a release before yak-model-v8 gave a call, which named no app.
let unowned = (call: string, executor: string): Inference => {
  let root = `inference/${executor}/${call}/`
  return {
    call,
    executor,
    request: root + 'request',
    receipt: root + 'receipt',
  }
}

/** Whether a job's keys are the ones its call and executor have. */
export let keyed = (job: Inference): boolean => {
  let app = callsApp(job.request)
  let own = app
    ? identity(app, job.call, job.executor)
    : unowned(job.call, job.executor)
  return /^[\w-]{1,100}$/.test(job.call) &&
    job.request === own.request && job.receipt === own.receipt
}

/** The job an ask was pinned to when its request was frozen. */
export let pinnedJob = (
  call: string,
  pinned: { executor?: unknown; request?: unknown },
): Inference => {
  let request = String(pinned.request)
  return {
    call,
    executor: String(pinned.executor),
    request,
    receipt: callRoot({ request }) + 'receipt',
  }
}
