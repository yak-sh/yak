// The UX host a reply's parts read through: browse's, with a `front` that
// reads the server's graph, so a package's part (@yaks/session's) sees the
// rows it asks for, and links to their pages. A UX component's own state
// (CamelCase) stays in the page's graph.
import { computed, effect } from '@preact/signals-core'
import type { Bundle } from '@yaks/graph'
import type { Front, Host } from '@yaks/ux'
import {
  ent,
  findEid,
  openHold,
  queryEids,
  querySubscription,
  row,
} from '../live.ts'
import { parseQuery, resolveRefs } from '../query.ts'
import { idOf } from '../types.ts'
import { entityPath } from '../url.ts'
import { front } from './fields.tsx'
import { bundle, ux } from './registry.ts'

let held = (eid: string) => row(eid).value ? bundle(ent(eid)) : undefined
let rowsOf = (eids: string[]) => eids.map(held).filter((b): b is Bundle => !!b)

let PAGE_STATE = /^\.[A-Z]|\.local\b/
// rows named by id are held as rows: the query grammar can't ask them
let BY_ID = /^\.entity\.eid=([^&]+)/

let asked = (line: string) => {
  let ids = BY_ID.exec(line)?.[1].split(',')
  if (ids) {
    // the components the line requires of those rows
    let needs = line.split('&').flatMap((c) => /^\.(\w+)$/.exec(c)?.[1] ?? [])
    return {
      hold: { rows: ids },
      read: () => ({
        rows: rowsOf(ids).filter((b) => needs.every((n) => b[n])),
        ready: true,
        refused: undefined,
      }),
    }
  }
  let preds = resolveRefs(parseQuery(line), findEid)
  return {
    hold: { query: preds, source: line },
    read: () => {
      let state = querySubscription(preds, line)?.state
      let rows = rowsOf(queryEids(preds).value)
      // a `.fields` path reaches the far end of an edge, a row of its own
      let far = rowsOf(
        rows.flatMap((b) => (b.edge as { to?: string } | undefined)?.to ?? []),
      )
      return {
        rows: far.length ? [...rows, ...far] : rows,
        ready: !state || state.status == 'ready',
        refused: state?.status == 'failed' ? state.reason : undefined,
      }
    },
  }
}

let watch: Front['watch'] = (line) => {
  if (PAGE_STATE.test(line)) return front.watch(line)
  let { hold, read } = asked(line)
  let now = computed(read)
  return {
    get value() {
      return now.value.rows
    },
    get ready() {
      return now.value.ready
    },
    get refused() {
      return now.value.refused
    },
    // held while something draws it
    subscribe: (changed) => {
      let off = openHold(hold)
      let stop = effect(() => changed(now.value.rows))
      return () => {
        stop()
        off()
      }
    },
  }
}

let made: Host | undefined
export let served = (): Host =>
  made ??= Object.create(ux, {
    front: {
      value: {
        watch,
        mutate: (bundles: Bundle[]) => front.mutate(bundles),
        ent: (eid: string) => held(eid) ?? front.ent(eid),
      } satisfies Front,
    },
    link: { value: (eid: string) => entityPath(idOf(ent(eid))) },
  }) as Host
