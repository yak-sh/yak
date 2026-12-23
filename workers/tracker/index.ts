// The tracker Worker's entry: @yaks/tracker/hosted, lent the runtime and the
// mail providers config.ts names.
import { DurableObject, env, waitUntil } from 'cloudflare:workers'
import { faults } from '@yaks/api'
import { system } from '@yaks/fp'
import {
  type Env,
  type Message,
  reporting,
  sign,
  Tracker as Store,
  worker,
} from '@yaks/tracker/hosted'
import { deferred } from '@yaks/workerd'
import { post } from './config.ts'

// What @yaks/api catches and answers here, or meets with nobody to answer (a
// socket's message, a subscription's refresh), is reported to this Worker's
// own queue, named by where it was caught, before the invocation ends.
faults((error, where) => waitUntil(reporting(env as Env)(error, where)))

// Every method a caller reaches through the TRACKERS binding (`Stub`) is
// named here, or the runtime answers that it "does not implement" it.
export let Tracker = deferred(
  DurableObject,
  () =>
    Promise.resolve((...[ctx, env]: ConstructorParameters<typeof Store>) =>
      new Store(ctx, env, undefined, undefined, undefined, post)
    ),
  'fetch ingest ingestTrace settle enroll changed admitTrace bugs resolve archive unseen monitor alarm webSocketMessage webSocketClose'
    .split(' '),
)

let entry = (env: Env) => worker(env, sign, system, waitUntil, post)
export default {
  fetch: (request: Request, env: Env) => entry(env).fetch(request),
  queue: (batch: { messages: Message[] }, env: Env) =>
    entry(env).queue(batch.messages),
  scheduled: (_event: unknown, env: Env) => entry(env).scheduled(),
}
