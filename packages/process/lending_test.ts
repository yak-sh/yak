// Which hosts lend the workers' bell (./graph.ts), and what stopping one does.
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { processDoc } from './comp.ts'
import { type Hiring, workers } from './graph.ts'

let vocab = loadVocab([processDoc])
let g = graph({ storage: ram(vocab), vocab })

let host = (more: Partial<Hiring> = {}) => {
  let stop = new AbortController()
  let asked: string[] = []
  let releases: (() => void | Promise<void>)[] = []
  let it: Hiring = {
    graph: g,
    config: { workers: { letters: {} } },
    roles: ['graph', 'effects'],
    works: (worker) => {
      asked.push(worker)
      return Promise.resolve({ command: 'yak' })
    },
    stopping: stop.signal,
    defer: (release) => void releases.push(release),
    ...more,
  }
  return { it, stop, asked, releases }
}

test('only a host that works the effects lends the bell', () => {
  let lends = (more: Partial<Hiring>) => Object.keys(workers(host(more).it))
  equal(lends({}), ['process'])
  equal(lends({ roles: ['graph'] }), [])
  equal(lends({ config: {} }), [])
  equal(lends({ works: undefined }), [])
})

let ended = host()
let { process: bell } = workers(ended.it)
ended.stop.abort()
test('a host that is stopping starts no worker', async () => {
  await bell.ring('letters')
  for (let release of ended.releases) await release()
  equal([ended.asked, ended.releases.length], [[], 1])
})
