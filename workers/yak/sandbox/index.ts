// yak-sandbox's entry: @yaks/sandbox/workbench-object over the SDK's class.
// The SDK is code compiled when an isolate starts, so it lives in this Worker's
// upload, where only the isolates that run a sandbox compile it.
import { env } from 'cloudflare:workers'
import * as sdk from '@cloudflare/sandbox'
import { outgoing } from '@yaks/platform/app-outbound'
import { apex, type Host } from '@yaks/platform/host'
import { type Sdk, workbenchObject } from '@yaks/sandbox/workbench-object'

let platform = { apex: apex(env as Host), carry: outgoing }

export let Workbench = workbenchObject(
  sdk.Sandbox as unknown as Sdk,
  platform,
)
/** The same object over the coder image (coder/Dockerfile), whose start command
 * puts the image's checkout in a new sandbox's workspace. */
export let Coder = workbenchObject(
  sdk.Sandbox as unknown as Sdk,
  platform,
  { name: 'Coder', start: 'yak-coder-start', signs: ['github.com'] },
)
export let ContainerProxy = sdk.ContainerProxy

export default {
  fetch: () => new Response(null, { status: 404 }),
}
