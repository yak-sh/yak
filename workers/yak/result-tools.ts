import { jqRegex } from '@yaks/context/result'
import { argsOf, type Bundle, type Graph, type Tool } from '@yaks/graph'
import { valued } from '@yaks/tools/value'
import { KEPT, PATIENCE } from '@yaks/tools/outlast'
import { CallError } from '@yaks/tools/errors'
import { resultDoor } from './build-door.ts'
import { opened } from './anon.ts'
import { queryResult } from './result-query.ts'
import { resultOf } from './outlast.ts'
import { keepResult, missingResult, readResult, unheld } from './results.ts'
import {
  apart,
  APP,
  type Args,
  type Ctx,
  inSpace,
  SPACE,
  timedFor,
} from './tool.ts'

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
          () => queryResult(local.graph, id, query, source, local.person),
          () => unheld(id),
        )
        : await door('query', { id, query, source: source.entity.eid }),
  }
}

export let resultTools = (ctx: Ctx, local?: ResultHost): Tool[] => [{
  name: 'result_query',
  title: 'Query kept result',
  step: {
    doing: 'Looking through an earlier answer…',
    done: 'Looked through an earlier answer',
    icon: 'look',
  },
  description: 'Run a jq filter against a complete tool result kept by id in ' +
    'this space. The filter runs on the whole kept answer, not on its rows: ' +
    'a graph answer is {"result": [rows]}, so .result[:3] gives the first ' +
    'three rows, where .[:3] fails. Custom tool answers keep their exact ' +
    'data under .structuredContent, with text in .content; a kept query ' +
    'output is {"values": [...]}. Follow the shape.path in the saved ' +
    'result summary. Returns {values: [...]} for the jq output stream. ' +
    'Supports select, map, slices, projections, ' +
    'sort_by, group_by, length and other jq filters. Large query outputs are ' +
    'kept again with an id and preview. code_mode can also await results.read(id).',
  inputSchema: {
    type: 'object',
    properties: {
      space: SPACE,
      app: APP,
      scope: {
        type: 'string',
        enum: ['catalogue'],
        description:
          'Use catalogue for a kept result from an anonymous public directory tool, as its summary indicates.',
      },
      id: { type: 'string', description: 'The kept result entity id.' },
      query: {
        type: 'string',
        description:
          'A jq filter, for example .result[:3] | map(.entity.eid). ' +
          jqRegex,
      },
    },
    required: ['id', 'query'],
    additionalProperties: false,
  },
  outputSchema: { type: 'object' },
  readOnly: true,
  run: async (call) => {
    let args = argsOf(call)
    return [valued(
      call,
      await resultStore(ctx, args, local).query(
        String(args.id),
        String(args.query),
        call,
      ),
    )]
  },
}, {
  name: 'result_wait',
  title: 'Get a pending tool result',
  description:
    'Get the answer to a tool call that said it is still running, by the ' +
    `result_handle in the pending reply's first JSON block and structuredContent. It waits up to ${
      PATIENCE / 1000
    } seconds for the answer, so call ` +
    'it at once, without waiting first; if the call is still running then, ' +
    'call result_wait again with the same handle. The same handle can ' +
    `retrieve a completed answer for ${
      KEPT / 60_000
    } minutes without running the tool again.`,
  inputSchema: {
    type: 'object',
    properties: {
      result_handle: {
        type: 'string',
        description: 'the result_handle of the pending reply',
      },
    },
    required: ['result_handle'],
    additionalProperties: false,
  },
  readOnly: true,
  run: (call) =>
    resultOf(
      ctx.env.OUTLAST,
      ctx.env.SESSION_SECRET,
      String(argsOf(call).result_handle),
      ctx.person,
      ctx.who,
      call.entity.eid,
      timedFor(ctx, call.entity.eid),
      ctx.env.CLOCK,
    ),
}]
