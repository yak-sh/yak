// yak-sandbox's entry: @yaks/platform/workbench-object over the SDK's class.
// The SDK is code compiled when an isolate starts, so it lives in this Worker's
// upload, where only the isolates that run a sandbox compile it.
import { env } from 'cloudflare:workers'
import * as sdk from '@cloudflare/sandbox'
import {
  type Env,
  type Sdk,
  workbenchObject,
} from '@yaks/platform/workbench-object'

export let Workbench = workbenchObject(
  sdk.Sandbox as unknown as Sdk,
  env as unknown as Env,
)
/** The same object over the coder image (coder/Dockerfile), whose start command
 * puts the image's checkout in a new sandbox's workspace. */
export let Coder = workbenchObject(
  sdk.Sandbox as unknown as Sdk,
  env as unknown as Env,
  { name: 'Coder', start: 'yak-coder-start', signs: ['github.com'] },
)
export let ContainerProxy = sdk.ContainerProxy

export default {
  fetch: () => new Response(null, { status: 404 }),
}
