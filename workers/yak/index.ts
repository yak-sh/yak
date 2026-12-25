// The kernel Worker's entry: the Worker @yaks/workerd composes from its config
// (config.ts `worker`, written into worker-facets.ts with its plugins'
// facets), and the classes wrangler.toml binds, spelled once because its
// migrations fix their names.
import { WorkflowEntrypoint } from 'cloudflare:workers'
import { signer } from '@yaks/secrets/signed'
import { PLATFORM } from '@yaks/platform/names'
import type { PosterInput, PosterStep } from '@yaks/blob/stream-posters'
import type { Env } from './env.ts'
import { compose } from '@yaks/workerd/compose'
import { headed } from '@yaks/workerd/upgrade'
import { config, facets } from './worker-facets.ts'

let yak = compose(config, facets)

export default {
  ...yak.default,
  fetch: async (...args: Parameters<typeof yak.default.fetch>) => {
    let began = Date.now()
    let res = await yak.default.fetch(...args)
    let timing = res.headers.get('server-timing')
    if (!timing?.includes('dashboard_version;')) return res
    let headers = new Headers(res.headers)
    headers.append(
      'server-timing',
      `kernel_entry;dur=${Date.now() - began};desc="${
        new Date(began).toISOString()
      }"`,
    )
    return headed(res, headers)
  },
}
export let {
  Store,
  ObjectAssets,
  ReleaseAssets,
  AppDispatch,
  Remakes,
  Upkeep,
  Account,
  Steps,
  SpaceSteps,
  Mail,
  Texts,
  AppLetters,
  SpaceLetters,
  Wire,
  Builder,
  PageGraph,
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
  ctx: { waitUntil(work: Promise<unknown>): void }
  run(event: { payload: PosterInput }, step: PosterStep): Promise<unknown>
}

export class VideoPoster extends PosterWorkflow {
  override async run({ payload }: { payload: PosterInput }, step: PosterStep) {
    let { workPoster } = await import('@yaks/blob/stream-posters')
    let { r2RawObjects } = await import('@yaks/platform/bucket')
    let { bound, observer, within } = await import('@yaks/workerd/defects')
    let env = this.env
    return within(
      env,
      { request: 'Video poster', blob: payload.key },
      async () => {
        if (!env.MEDIA || !env.STREAM || !env.SESSION_SECRET) {
          throw new Error('Missing video poster bindings')
        }
        // A step's work can run outside this invocation, so its observer is
        // kept in it.
        let observe = observer()
        await workPoster(
          step,
          env.MEDIA,
          env.STREAM,
          r2RawObjects(env.BLOBS),
          payload,
          signer(env.SESSION_SECRET),
          env.APEX ?? PLATFORM,
          { clock: env.CLOCK, observe: observe && bound(observe) },
        )
      },
      undefined,
      { retain: (work) => this.ctx.waitUntil(work) },
    )
  }
}
