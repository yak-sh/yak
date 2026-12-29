import { rewordedPath } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { type Expr, type Query, sources } from './ast.ts'
import type { Backings, Derived, DerivedScope } from './derived.ts'

let naming = (from: Vocab, to: Vocab) => {
  let name = (path: string) => rewordedPath(path, from, to)
  let read = <T extends Expr | Query>(node: T): T =>
    sources(node, (table, alias, source) => {
      if (source.t != 'table' || source.physical) return source
      let named = name(table)
      return named == table ? source : {
        ...source,
        name: named,
        as: alias ?? table,
      }
    })
  return { name, read }
}

/** Bind a package's derived expressions to the store's component labels. */
export let derivedIn = (derived: Derived, from: Vocab, to: Vocab): Derived => {
  if (from === to) return derived
  let { name, read } = naming(from, to)
  let scopeIn = (scope?: DerivedScope) =>
    scope && { masked: scope.masked.map((c) => rewordedPath(c, to, from)) }
  return Object.fromEntries(
    Object.entries(derived).map(([path, prop]) => [
      name(path),
      {
        ...prop,
        ...prop.deps ? { deps: prop.deps.map(name) } : {},
        expr: (owner: Expr, scope?: DerivedScope) =>
          read(prop.expr(owner, scopeIn(scope))),
        ...prop.text ? { text: (value: Expr) => read(prop.text!(value)) } : {},
        ...prop.select
          ? {
            select: (values: Expr[], scope?: DerivedScope) => {
              let selected = prop.select!(values, scopeIn(scope))
              return selected && read(selected)
            },
          }
          : {},
        ...prop.test
          ? {
            test: (owner: Expr, values: Expr[], scope?: DerivedScope) => {
              let tested = prop.test!(owner, values, scopeIn(scope))
              return tested && read(tested)
            },
          }
          : {},
      },
    ]),
  )
}

/** Bind the tables a package's computed components use to the store. */
export let backingsIn = (
  backings: Backings,
  from: Vocab,
  to: Vocab,
): Backings => {
  if (from === to) return backings
  let { name, read } = naming(from, to)
  return Object.fromEntries(
    Object.entries(backings).map(([comp, backing]) => [
      name(comp),
      {
        ...backing,
        rows: read(backing.rows),
        ...backing.about ? { about: read(backing.about) } : {},
        ...backing.told ? { told: read(backing.told) } : {},
        ...backing.held
          ? {
            held: (
              ...[comp, props]: Parameters<NonNullable<typeof backing.held>>
            ) => read(backing.held!(rewordedPath(comp, to, from), props)),
          }
          : {},
        ...backing.select
          ? {
            select: Object.fromEntries(
              Object.entries(backing.select).map(([prop, select]) => [
                prop,
                (values: Expr[]) => read(select(values)),
              ]),
            ),
          }
          : {},
      },
    ]),
  )
}
