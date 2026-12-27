// Which graph a caller's kept result is in: the space (or public app, or the
// public catalogue) of the call that kept it. A host lends the caller's
// admission and its call to the graph a scope is kept in.
import type { Bundle, Graph } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { keepResult, missingResult, readResult, unheld } from './kept-result.ts'
import { queryResult } from './result-query.ts'

/** A caller already standing inside the graph that keeps its results. */
export type ResultHost = { graph: Graph; person: string; space: string }

/** A space, as far as keeping results needs one. */
export type ResultSpace = { eid: string; slug: string }

/** What a host lends for one caller. */
export type ResultScope = {
  /** the caller, none where nobody is signed in */
  person: string | null
  /** asks the graph `space` keeps results in, as `reader` */
  door: (
    space: { eid: string },
    reader: string,
    path: string,
    body: Record<string, unknown>,
  ) => Promise<unknown>
  /** the app the arguments name, where anyone may read it */
  publicApp: (
    args: Record<string, unknown>,
  ) => Promise<{ space: ResultSpace; app: ResultSpace }>
  /** the slug of the space a call that names none works in */
  here: () => Promise<string>
  /** the space the arguments name, refused where the caller may not enter */
  enter: (args: Record<string, unknown>) => Promise<ResultSpace>
  /** the caller's spaces */
  spaces: () => Promise<ResultSpace[]>
  /** parts an app said as `<space>/<app>` into its two arguments */
  apart: (args: Record<string, unknown>) => void
}

export type ResultStore = {
  keep: (value: unknown, source: Bundle) => Promise<unknown>
  read: (id: string) => Promise<unknown>
  query: (id: string, query: string, source: Bundle) => Promise<unknown>
}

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

/** The results one caller keeps, reads and queries: in the graph it already
 * stands in, or in the scope its arguments name. */
export let resultStore = (
  scope: ResultScope,
  args: Record<string, unknown> = {},
  local?: ResultHost,
): ResultStore => {
  args = { ...args }
  let publicly = async (path: string, body: Record<string, unknown>) => {
    let { space, app } = await scope.publicApp(args)
    let value = await within(
      () => scope.door(space, 'public:' + app.eid, path, body),
      () => missingResult(`the public app ${space.slug}/${app.slug}`),
    )
    return value && typeof value == 'object' && 'id' in value
      ? { ...value, space: space.slug, app: app.slug }
      : value
  }
  let door = async (path: string, body: Record<string, unknown>) => {
    scope.apart(args)
    // Public directory tools have no app or person's space. Their snapshots
    // share one system graph, separate from every person's private results.
    if (
      !args.space && !args.app && (!scope.person || args.scope == 'catalogue')
    ) {
      let value = await within(
        () =>
          scope.door(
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
    if (!scope.person) return publicly(path, body)
    let slug = args.space ?? await scope.here()
    let space: ResultSpace
    try {
      space = await scope.enter({ ...args, space: slug })
    } catch (error) {
      if (
        error instanceof CallError && error.code == 'access' && args.space &&
        args.app
      ) {
        return publicly(path, body)
      }
      throw error
    }
    // A result kept by a call in another of the caller's spaces is read there:
    // the refusal names which, and the call that reads it.
    let look = async () => {
      let person = scope.person!
      let mine = (await scope.spaces())
        .filter((s) => s.eid != space.eid).slice(0, LOOKED)
      let held = await Promise.all(
        mine.map((s) =>
          scope.door(s, person, 'has', { id: body.id }).catch(() => false)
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
      () => scope.door(space, scope.person!, path, body),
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
