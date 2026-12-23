import type { Bundle, Graph, Tool } from '@yaks/graph'
import { aimed } from '@yaks/platform/aim'
import { loadTools } from '@yaks/graph/tools'
import { docs } from '@yaks/context/result-tools-vocab'
import { runs, slots } from '@yaks/context/tools'
import { slotted } from '@yaks/vocab/tools'
import { CallError } from '@yaks/tools/errors'
import { resultDoor } from './build-door.ts'
import { opened } from './anon.ts'
import { queryResult } from '@yaks/context/result-query'
import { resultOf } from './outlast.ts'
import {
  keepResult,
  missingResult,
  readResult,
  unheld,
} from '@yaks/context/kept-result'
import { apart, type Args, type Ctx, inSpace, timedFor } from './tool.ts'

/** A running Operator already stands inside the space's durable graph. */
export type ResultHost = { graph: Graph; person: string; space: string }

// A read of a result its scope does not hold is refused in `miss`'s words.
let within = async <T>(
  read: () => Promise<T>,
  miss: () => CallError | Promise<CallError>,
): Promise<T> => {
  try {
    return await read()
  } catch (error) {
    if (error instanceof CallError && error.code == 'missing') {
      throw await miss()
    }
    throw error
  }
}

// The most of a caller's other spaces a missing result is looked for in.
let LOOKED = 12

export let resultStore = (ctx: Ctx, args: Args = {}, local?: ResultHost) => {
  args = { ...args }
  let publicly = async (path: string, body: Record<string, unknown>) => {
    let [{ space, app }] = await opened(ctx, args)
    let value = await within(
      () => resultDoor(ctx.env, space, 'public:' + app.eid, path, body),
      () => missingResult(`the public app ${space.slug}/${app.slug}`),
    )
    return value && typeof value == 'object' && 'id' in value
      ? { ...value, space: space.slug, app: app.slug }
      : value
  }
  let door = async (path: string, body: Record<string, unknown>) => {
    apart(args)
    // Public directory tools have no app or person's space. Their snapshots
    // share one system graph, separate from every person's private results.
    if (
      !args.space && !args.app && (!ctx.person || args.scope == 'catalogue')
    ) {
      let value = await within(
        () =>
          resultDoor(
            ctx.env,
            { eid: 'public-results' },
            'public:catalogue',
            path,
            body,
          ),
        () => missingResult('the catalogue'),
      )
      return value && typeof value == 'object' && 'id' in value
        ? {
          ...value,
          scope: 'catalogue',
          message:
            'The complete public result is kept in the catalogue graph. ' +
            'Use result_query({scope:"catalogue", id, query}) with jq syntax to narrow it. The preview is abbreviated.',
        }
        : value
    }
    if (!ctx.person) return publicly(path, body)
    let slug = args.space ?? ctx.entered?.space.slug ??
      (await ctx.dir.narrowedTo())?.slug ?? (await ctx.dir.own(ctx.person)).slug
    let admitted
    try {
      admitted = await inSpace(ctx, { ...args, space: slug }, false, true)
    } catch (error) {
      if (
        error instanceof CallError && error.code == 'access' && args.space &&
        args.app
      ) {
        return publicly(path, body)
      }
      throw error
    }
    let { space } = admitted
    // A result kept by a call in another of the caller's spaces is read there:
    // the refusal names which, and the call that reads it.
    let look = async () => {
      let person = ctx.person!
      let mine = (await ctx.dir.spaces(person))
        .filter((s) => s.eid != space.eid).slice(0, LOOKED)
      let held = await Promise.all(
        mine.map((s) =>
          resultDoor(ctx.env, s, person, 'has', { id: body.id }).catch(() =>
            false
          )
        ),
      )
      let at = mine.find((_, i) => held[i] === true)
      return at
        ? {
          space: at.slug,
          id: body.id,
          ...body.query == null ? {} : { query: body.query },
        }
        : null
    }
    let value = await within(
      () => resultDoor(ctx.env, space, ctx.person!, path, body),
      async () =>
        missingResult(
          `the space ${space.slug}`,
          body.id == null ? undefined : await look(),
        ),
    )
    return value && typeof value == 'object' && 'id' in value
      ? { ...value, space: space.slug }
      : value
  }
  return {
    keep: async (value: unknown, source: Bundle) =>
      local
        ? await keepResult(local.graph, value, source, local.person)
        : await door('keep', { value, source: source.entity.eid }),
    read: async (id: string) =>
      local
        ? await within(
          () => readResult(local.graph, id, local.person),
          () => unheld(id),
        )
        : await door('read', { id }),
    query: async (id: string, query: string, source: Bundle) =>
      local
        ? await within(
          () => queryResult(local.graph, id, query, local.person),
          () => unheld(id),
        )
        : await door('query', { id, query, source: source.entity.eid }),
  }
}

/** The result tools as seen by the same caller that retained their answers. */
export let resultTools = (ctx: Ctx, local?: ResultHost): Tool[] =>
  loadTools(
    docs.map(aimed),
    runs(undefined, {
      reach: {
        query: (args, call) =>
          resultStore(ctx, args, local).query(
            String(args.id),
            String(args.query),
            call,
          ),
        wait: (handle, call) =>
          resultOf(
            ctx.env.OUTLAST,
            ctx.env.SESSION_SECRET,
            handle,
            ctx.person,
            ctx.who,
            call.entity.eid,
            timedFor(ctx, call.entity.eid),
            ctx.env.CLOCK,
          ),
      },
    }),
  ).map((tool) => slotted(tool, slots))
