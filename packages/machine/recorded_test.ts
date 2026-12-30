// A start cut off by a restart: the record is written before the machine is
// asked, so a retry has to learn from the machine whether the command ran.
import { equal, test, throws } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { processDoc } from '@yaks/process'
import { machineDoc } from './vocab.ts'
import { recordedWorkspace } from './recorded.ts'
import type { Workspace } from './workspace.ts'

let vocab = loadVocab([kernelDoc, machineDoc, processDoc])
let g = graph({ storage: ram(vocab), vocab })
let workspace = mint()
await g.apply([{ entity: { eid: workspace }, workspace: { root: '/repo' } }])

// A machine with ids of its own. Its first start is cut off, before the
// command launches or once it has.
let machine = (cut?: 'before' | 'after') => {
  let launched: string[] = []
  let known = new Set<string>()
  let port: Workspace = {
    start: (command, _cwd, call) => {
      let now = cut
      cut = undefined
      if (now == 'before') return Promise.reject(new Error('cut'))
      launched.push(command)
      known.add(`its ${call}`)
      return now
        ? Promise.reject(new Error('cut'))
        : Promise.resolve(`its ${call}`)
    },
    receipt: (call) =>
      Promise.resolve(known.has(`its ${call}`) ? `its ${call}` : undefined),
    look: (id) => Promise.resolve(known.has(id) ? { exit: { code: 0 } } : null),
    tail: () => Promise.resolve([]),
    kill: () => Promise.resolve(),
    read: () => Promise.resolve(''),
    stat: () => Promise.resolve([]),
    write: () => Promise.resolve(),
  }
  return { launched, known, on: recordedWorkspace(g, workspace, port) }
}

let early = machine('before'), one = mint()
await throws(() => early.on.start('make', '/repo', one))
test('a start cut off before the machine launched it leaves no receipt, and its retry launches it', async () => {
  equal(await early.on.receipt!(one), undefined)
  let id = await early.on.start('make', '/repo', one)
  equal(early.launched, ['make'])
  equal(await early.on.receipt!(one), id)
  equal((await early.on.look(id))?.exit, { code: 0 })
})

let late = machine('after'), two = mint()
await throws(() => late.on.start('make', '/repo', two))
test('a start cut off after the machine launched it is found, never launched twice', async () => {
  let id = await late.on.receipt!(two)
  equal(await late.on.start('make', '/repo', two), id)
  equal(late.launched, ['make'])
  equal((await late.on.look(id!))?.exit, { code: 0 })
})

let lost = machine(), three = mint()
let gone = await lost.on.start('make', '/repo', three)
lost.known.clear()
test('a command its machine started and then lost is not launched again', async () => {
  equal(await lost.on.start('make', '/repo', three), gone)
  equal(lost.launched, ['make'])
  equal(await lost.on.look(gone), null)
})
