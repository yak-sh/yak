// Explicit input reopens a transcript. A knock on a closed task session
// belongs to its project, or stays pending if the task has no project.
import { after, together } from '@yaks/fp'
import type { Bundle, Comp, Tx } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { and, eq, fields, list, present } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { SESSION } from './comp.ts'
import { MAIL_SESSION } from './mail-route.ts'
import { kindOf } from './state.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let ref = (b: Bundle | undefined, name: string, prop: string) => {
  let id = comp(b, name)?.[prop]
  return typeof id == 'string' ? id : ''
}
let unique = (ids: string[]) => [...new Set(ids.filter(Boolean))]

let addressed = (b: Bundle): string[] => [
  !b.lines && !b.notice && kindOf(b) == 'input'
    ? ref(b, 'entry', 'session')
    : '',
  ref(b, 'knock', 'target'),
  ref(b, 'deliver', 'to'),
  ref(b, MAIL_SESSION, 'session'),
]

let homes = (tx: Tx, vocab: Vocab | undefined, tasks: Bundle[]) => {
  let read = (prop: string, name: string) => {
    let ids = unique(tasks.map((b) => ref(b, SESSION, prop)))
    return ids.length && vocab?.comp(name) ? tx.get(ids, [name]) : []
  }
  return after(
    together([read('task', 'filed'), read('persona', 'persona')]),
    ([work, wear]) => {
      let rows = new Map([...work, ...wear].map((b) => [b.entity.eid, b]))
      return new Map(tasks.map((b) => [
        b.entity.eid,
        ref(rows.get(ref(b, SESSION, 'task')), 'filed', 'project') ||
        ref(rows.get(ref(b, SESSION, 'persona')), 'persona', 'home'),
      ]))
    },
  )
}

let route = (
  bundles: Bundle[],
  marked: Bundle[],
  taskHomes: Map<string, string>,
) => {
  let closed = new Set(marked.map((b) => b.entity.eid))
  let reopen = new Set<string>()
  let routed = bundles.map((b) => {
    let to = ref(b, 'knock', 'target')
    let project = taskHomes.get(to)
    if (project) {
      return { ...b, knock: { ...comp(b, 'knock'), target: project } }
    }
    let input = !b.delivery && !b.intake && addressed(b)[0]
    for (let id of addressed(b)) {
      if (closed.has(id) && (!taskHomes.has(id) || id == input)) reopen.add(id)
    }
    return b
  })
  return [
    ...routed,
    ...[...reopen].map((eid): Bundle => ({
      entity: { eid },
      [SESSION]: { ended: null },
    })),
  ]
}

export let reopening = hook(
  ['entry', 'knock', 'deliver', MAIL_SESSION],
  (bundles, tx, _, ctx) => {
    let ids = unique(bundles.flatMap(addressed))
    if (!ids.length) return bundles
    let vocab = (ctx?.graph as { vocab?: Vocab } | undefined)?.vocab
    return after(
      tx.read(and(
        eq('entity.eid', list(...ids)),
        present(`${SESSION}.ended`),
        fields(
          'entity.eid',
          ...vocab?.prop(SESSION, 'task')
            ? [`${SESSION}.task`, `${SESSION}.persona`]
            : [],
        ),
      )),
      (marked) =>
        marked.length
          ? after(
            homes(tx, vocab, marked.filter((b) => ref(b, SESSION, 'task'))),
            (taskHomes) => route(bundles, marked, taskHomes),
          )
          : bundles,
    )
  },
)
