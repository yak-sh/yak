// Lend code_mode (@yaks/connector/code-tools) this Worker's reach, admission,
// kept results, REPLs, evaluator and outlasting calls.
import { codeTools } from '@yaks/connector/code-tools'
import { reporter } from '@yaks/connector/tool-reporter'
import { stripping } from '@yaks/esbuild/app-compiler'
import { graphOver } from '@yaks/operator/operator-graph'
import { url } from '@yaks/platform/host'
import { sharing } from '@yaks/workerd/shared'
import { connected, reaching, searching } from './agent.ts'
import { builderOf } from './build-door.ts'
import { connectedTools } from './connected-mcp.ts'
import { inReach } from './declared.ts'
import { type Env, hasScriptBrowser } from './env.ts'
import { outlasted } from '@yaks/connector/outlasted-call'
import { runKey } from '@yaks/connector/outlast-home'
import { admitted, hearing } from './refusals.ts'
import { resultStore, resultTools } from './result-tools.ts'
import { type Ctx, inApp, inSpace } from './tool.ts'

// The puppeteer a script's browser runs (puppeteer-asset.ts), read from this
// version's assets once per isolate, and only by a script that browses.
let modules = new WeakMap<Env['ASSETS'], string>()
let puppeteer = (env: Env) =>
  sharing(modules, env.ASSETS, async () => {
    let r = await env.ASSETS.fetch(new Request(url(env, '/_puppeteer.js')))
    if (r.ok) return await r.text()
    await r.body?.cancel()
    throw new Error(`script puppeteer ${r.status}`)
  })

export let { coded, scripted } = codeTools<Ctx>({
  // Read when used: these modules load one another.
  connected: (...args) => connected(...args),
  reaching: (...args) => reaching(...args),
  searching: (...args) => searching(...args),
  inApp: (...args) => inApp(...args),
  inSpace: (...args) => inSpace(...args),
  inReach: (ctx) => inReach(ctx),
  results: (...args) => resultStore(...args),
  resultTools: (...args) => resultTools(...args),
  connectedTools: (ctx) => connectedTools(ctx),
  evaluate: ({ env }) => env.CODE_MODE,
  billed: ({ env }) => !!env.LOADER,
  strip: ({ env }) => env.ESBUILD ? stripping(env) : undefined,
  browser: ({ env }) =>
    env.LOADER && hasScriptBrowser(env) ? () => puppeteer(env) : undefined,
  repls: ({ env }) =>
    env.REPLS ? (space) => graphOver(builderOf(env, space)) : undefined,
  outlasting: (ctx, call, args) =>
    ctx.outlast && ctx.env.OUTLAST && ctx.env.SESSION_SECRET
      ? outlasted(
        ctx.env.OUTLAST,
        runKey(ctx.person, 'code_mode', call.entity.eid),
        {
          tool: 'code_mode',
          call: call.entity.eid,
          args,
          person: ctx.person,
          who: ctx.who,
          ...(ctx.talk ? { talk: ctx.talk } : {}),
        },
        'The script is still running.',
        ctx.env.SESSION_SECRET,
        ctx.clock?.include,
        ctx.env.CLOCK,
      )
      : undefined,
  time: ({ env }) => env.CLOCK,
  report: (ctx) => reporter(ctx),
  refused: (ctx) => hearing(ctx.env, admitted(ctx)),
})
