// The Worker's bindings for the connector's outlasting calls and preview jobs.
import type { State } from '@yaks/durable-object/object'
import { Outlast } from '@yaks/connector/outlast-object'
import { copyOf } from '@yaks/directory/directory-copy'
import {
  type PreparedPreview,
  previewJob,
  type PreviewWork,
} from '@yaks/release/preview'
import type { Clock } from '@yaks/fp'
import { answered, running } from '../agent.ts'
import { directory, fetch } from '../directory.ts'
import { bound, type Env } from '../env.ts'
import type { Ctx, Tool } from '../tool.ts'
import { TOOLS } from '../tools.ts'
import { followed } from '../app-following.ts'

export let outlastObject = (
  state: State,
  env: Env,
  time: Clock | undefined = env.CLOCK,
  tool: (name: string) => Tool | undefined = (name) =>
    TOOLS.find((row) => row.name == name),
): Outlast<Ctx, PreviewWork, PreparedPreview> =>
  new Outlast(state, {
    open: () =>
      directory(bound(env.DIRECTORY, fetch, env), {
        copy: copyOf(env),
        time: env.CLOCK,
      }),
    context: (ctx): Ctx => ({
      ...ctx,
      env: ctx.who?.commerceRestricted
        ? { ...env, commerceRestricted: true }
        : env,
    }),
    operator: async (
      { person, operator: { administrative, local } },
      space,
      open,
    ) =>
      await (await import('../operator-context.ts')).operatorContext(
        env,
        { person, administrative },
        space,
        open,
        undefined,
        local,
      ),
    follow: followed,
    running,
    answered,
    scripted: async (...args) =>
      await (await import('../agent-code.ts')).scripted(...args),
    preview: async () => {
      let [{ buildPreview }, release] = await Promise
        .all([
          import('../preview.ts'),
          import('@yaks/release/app-preview'),
        ])
      return {
        name: previewJob,
        build: (work) => buildPreview(env, work),
        failed: release.failedPreview,
        retry: release.retryPreview,
        passing: release.movedPreview,
      }
    },
    wire: env,
    tool,
  }, time)
