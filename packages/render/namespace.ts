import { namesBetween } from '@yaks/graph'
import { reworded } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import type { Bundle } from '@yaks/match'
import type { Context, Registration, Rendering } from './types.ts'

/** Attribute renderers from one package so a match reads the package's words. */
export let contributed = <R extends Registration>(
  label: string,
  entries: readonly R[],
): R[] =>
  entries.map((entry) => ({
    ...entry,
    namespace: entry.namespace ?? { label },
  }))

let planned = new WeakMap<Registration, WeakMap<Vocab, Registration['match']>>()
export let matchIn = (
  entry: Registration,
  vocab: Vocab,
): Registration['match'] => {
  if (entry.match === true || !entry.namespace) return entry.match
  let local = vocab.in(entry.namespace)
  if (local === vocab) return entry.match
  let plans = planned.get(entry)
  if (!plans) planned.set(entry, plans = new WeakMap())
  let match = plans.get(vocab)
  if (!match) plans.set(vocab, match = reworded(entry.match, local, vocab))
  return match
}

export let viewIn = (
  entry: Registration,
  vocab: Vocab,
): {
  local: Vocab
  into: ReturnType<typeof namesBetween>
  out: ReturnType<typeof namesBetween>
} | undefined => {
  let local = entry.namespace ? vocab.in(entry.namespace) : vocab
  if (local === vocab) return
  return {
    local,
    into: namesBetween(vocab, local),
    out: namesBetween(local, vocab),
  }
}

export let needsIn = (
  entry: Registration,
  bundle: Bundle,
  vocab: Vocab,
): string[] =>
  entry.needs?.(viewIn(entry, vocab)?.into.read([bundle])[0] ?? bundle) ?? []

export let renderingIn =
  (entry: Registration, render: Rendering): Rendering => (bundle, h, ctx) => {
    let words = ctx.vocab && viewIn(entry, ctx.vocab)
    if (!words) return render(bundle, h, ctx)
    let { into, out, local } = words
    let keys = (context: Context, names: typeof into) => ({
      ...context,
      comp: context.comp && names.comp(context.comp),
      prop: context.comp && context.prop
        ? names.prop(context.comp, context.prop)
        : context.prop,
    })
    let get = ctx.get as ((eid: string) => Bundle | undefined) | undefined
    let query = ctx.query as ((q: string) => Bundle[] | undefined) | undefined
    let related = ctx.related as
      | ((eid: string, relation: string) => Bundle[])
      | undefined
    let node = into.read([bundle])[0]
    return render(node, (tag, props, ...children) => {
      let change = props?.onChange
      if (
        change && typeof change == 'object' && 'run' in change &&
        typeof change.run == 'function'
      ) {
        let run = change.run as (row: Bundle, input?: unknown) => Bundle
        props = {
          ...props,
          onChange: {
            ...change,
            run: (row: Bundle, input?: unknown) =>
              out.write([run(into.read([row])[0], input)])[0],
          },
        }
      }
      return h(tag, props, ...children)
    }, {
      ...ctx,
      ...keys(ctx, into),
      vocab: local,
      ...get
        ? {
          get: (eid: string) => {
            let found = get(eid)
            return found && into.read([found])[0]
          },
        }
        : {},
      ...query
        ? {
          query: (q: string) => {
            let found = query(out.query(q))
            return found && into.read(found)
          },
        }
        : {},
      ...related
        ? {
          related: (eid: string, relation: string) =>
            into.read(related(eid, out.comp(relation))),
        }
        : {},
      ...ctx.render
        ? { render: (name, opts) => ctx.render!(name, opts && keys(opts, out)) }
        : {},
    })
  }
