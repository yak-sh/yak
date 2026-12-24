#!/usr/bin/env -S deno run -A
// One-time: saved deletions made before T-10125 keep a pooled text's address
// (@yaks/sqlite/trash `$text`), not a second copy of the text.
//
//   deno run -A bin/trash-texts.ts <db> [--write]
//
// A text leaves its row only where the blob table answers its address with
// exactly that text; any other stays in place. Without --write it only counts.
// Imported transcript rows (`lines`) are left to T-10127, which packs them.
// Each batch is read outside a transaction and written in one of its own, and
// a row changed in between keeps what it holds. A second run changes nothing.

import { compose, facet } from '@yaks/cli/host'
import { read as config } from '@yaks/cli'
import { address, blobRead } from '@yaks/blob'
import type { Bundle, Comp } from '@yaks/graph'
import { as, col, each, from, select } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import {
  longText,
  pooled,
  retainedBodies,
  rewriteRetained,
} from '@yaks/sqlite/trash'
import { unit } from '@yaks/sqlite/unit'

let [db] = Deno.args.filter((a) => !a.startsWith('--'))
if (!db) throw new Error('usage: trash-texts.ts <db> [--write]')
let write = Deno.args.includes('--write')

// The words the box speaks, composed over memory: the file is only read here.
let cfg = config(`${Deno.env.get('HOME')}/.yak/yak.json`)
let { vocab } = await compose(
  { ...cfg, db: ':memory:', tracker: undefined, duties: false },
  ['graph'],
  facet,
  { process: false },
)
let pool = pooled(vocab, blobRead(vocab))
console.log('texts:', pool.map((p) => p.path).join(' '))

let d = open(db, { readOnly: !write })
let count = { rows: 0, imported: 0, moved: 0, texts: 0, inline: 0, saved: 0 }
let at = 0
while (true) {
  let page = retainedBodies(d, at, 500)
  if (!page.length) break
  at = page.at(-1)!.id
  count.rows += page.length
  let long = page.flatMap((was) => {
    let row = JSON.parse(was.body) as Bundle
    if (row.lines) return count.imported++, []
    let texts = pool.flatMap((p) => {
      let text = longText(row, p)
      return text === undefined ? [] : [{ p, text, sha: address(text) }]
    })
    return texts.length ? [{ was, row, texts }] : []
  })
  if (!long.length) continue
  let shas = [...new Set(long.flatMap((l) => l.texts.map((t) => t.sha)))]
  let sha = col('value', 'a')
  let held = new Map(
    d.query(select({
      cols: [as(sha, 'sha'), as(pool[0].text(sha), 'text')],
      from: from(each(shas), 'a'),
    })).map((r) => [String(r.sha), r.text]),
  )
  let ready = long.flatMap(({ was, row, texts }) => {
    let next: Bundle = { ...row }
    let names = { ...row.$text as unknown as Record<string, string> }
    for (let { p, text, sha } of texts) {
      if (held.get(sha) !== text) {
        count.inline++
        continue
      }
      let comp = { ...next[p.comp] as Comp }
      delete comp[p.prop]
      next[p.comp] = comp
      names[p.path] = sha
      count.texts++
    }
    if (!Object.keys(names).length) return []
    let body = JSON.stringify({ ...next, $text: names })
    if (body == was.body) return []
    count.moved++
    count.saved += was.body.length - body.length
    return [{ was, body }]
  })
  if (write && ready.length) {
    unit(
      d,
      () => ready.forEach(({ was, body }) => rewriteRetained(d, was, body)),
    )
  }
}
console.log(write ? 'moved' : 'would move', count)
Deno.exit(0)
