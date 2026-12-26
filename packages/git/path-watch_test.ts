// A watch on paths, and a wake that runs once for the landings that touch them.
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { loadVocab } from '@yaks/vocab'
import { gitDoc } from './comp.ts'
import { landedOn } from './path-watch.ts'

let words = loadVocab([kernelDoc, provenanceDoc, gitDoc])
let clock = Date.parse('2026-01-01T00:00:00Z')
let g = graph({ vocab: words, storage: ram(words) })
let [repo, other, docs, far] = Array.from(
  { length: 4 },
  () => crypto.randomUUID(),
)
await g.apply([
  { entity: { eid: docs }, path_watch: { root: repo, paths: ['docs/**'] } },
  { entity: { eid: far }, path_watch: { root: other, paths: ['docs/**'] } },
])

test('a landing is written on what watches its paths in its repository, afresh each time', async () => {
  let land = async (sha: string, paths: string[], now: number) => {
    let at = new Date(now).toISOString()
    let marks = await landedOn(g, repo, paths, sha, at)
    await g.apply(marks)
    return marks.map((m) => m.entity.eid)
  }
  let [a, b] = ['a'.repeat(40), 'b'.repeat(40)]
  equal(await land(a, ['src/a.ts'], clock), [])
  equal(await land(a, ['src/a.ts', 'docs/x/y.md'], clock), [docs])
  equal(await land(b, ['docs/z.md'], clock + 60_000), [docs])
  let [row] = await g.get([docs])
  let mark = row.path_landed as { commit?: string; at?: string }
  equal([mark.commit, mark.at], [b, new Date(clock + 60_000).toISOString()])
})
