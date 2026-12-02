// The kernel Worker's entry: the Worker @yaks/workerd composes from its config
// (config.ts `worker`, written into worker-facets.ts with its plugins'
// facets), and the classes wrangler.toml binds, spelled once because its
// migrations fix their names.
import { WorkflowEntrypoint } from 'cloudflare:workers'
import type { PosterInput, PosterStep } from '@yaks/platform/stream-posters'
import type { Env } from './env.ts'
import { compose } from '@yaks/workerd/compose'
import { config, facets } from './worker-facets.ts'

let yak = compose(config, facets)

export default yak.default
export let {
  Store,
  Wire,
  Builder,
  Purger,
  PublicDirectory,
  Outlast,
  Lexicon,
  Chats,
  Repl,
  Files,
  UploadPermissions,
  Site,
  Uses,
  Ads,
  Outbound,
  ScriptOutbound,
  ScriptTail,
  ScriptBrowser,
  SandboxOutbound,
  Reruns,
  ModelHost,
  ManagedBrowser,
  BrowserMachine,
} = yak.classes

let PosterWorkflow = WorkflowEntrypoint as unknown as new (
  ...args: never[]
) => {
  env: Env
  run(event: { payload: PosterInput }, step: PosterStep): Promise<unknown>
}

export class VideoPoster extends PosterWorkflow {
  override async run({ payload }: { payload: PosterInput }, step: PosterStep) {
    let { streamPoster } = await import('@yaks/platform/stream-posters')
    let { r2RawObjects } = await import('./lib/objects.ts')
    let { within } = await import('./defects.ts')
    let env = this.env
    return within(
      env,
      { request: 'Stream video poster', blob: payload.key },
      async () => {
        if (!env.STREAM || !env.SESSION_SECRET) {
          throw new Error(
            'Missing Stream poster bindings',
          )
        }
        await streamPoster(
          step,
          env.STREAM,
          r2RawObjects(env.BLOBS),
          payload,
          env.SESSION_SECRET,
          env.APEX,
        )
      },
    )
  }
}
