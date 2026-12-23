/**
 * `@yaks/tracker/hosted`: a tracker run by a Worker of its own. {@link Tracker}
 * is one scope's store as a Durable Object, and {@link worker} the Worker in
 * front of them: its doors, its queue's consumer and its minute monitor. The
 * Worker lends both its mail providers ({@link Post}).
 *
 * @module
 */
export { canaryHeaders, sign } from './auth.ts'
export { type Canary, canary, Failed } from './canary.ts'
export { platform } from './core.ts'
export type { Post } from './mail.ts'
export { Tracker } from './object.ts'
export type { Message } from './queue.ts'
export { type Env, reporting, type Stub, worker } from './worker.ts'
