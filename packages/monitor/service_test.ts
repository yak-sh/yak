import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { notifyDoc } from '@yaks/notify/vocab'
import { projectDoc } from '@yaks/project'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { type Options, service } from './service.ts'
import { docs } from './vocab.ts'

let vocab = loadVocab(
  [kernelDoc, docDoc, projectDoc, taskDoc, notifyDoc, ...docs],
  [kernelKeywords],
)
let sample = JSON.stringify({ cursor: '1', facts: {}, checks: [], events: [] })
let hangs: Partial<Options> = { command: ['sh', '-c', 'sleep 60'], timeout: 1 }
let answers: Partial<Options> = {
  // The second directive swallows the cursor the service appends.
  command: ['printf', '%s%.0s', sample],
  timeout: 60_000,
}
let breaks: Partial<Options> = { command: ['false'], timeout: 60_000 }

// Runs the service over one collector per pass, and says what it reported and
// on which pass. It stops once the passes run out.
let run = async (...passes: Partial<Options>[]) => {
  let g = graph({ storage: ram(vocab), vocab })
  await g.apply([{ entity: { eid: 'ops' }, project: {} }])
  let stop = new AbortController()
  let options: Options = {
    name: 'web box',
    project: 'ops',
    notify: 'ops',
    runbook: '/srv/README.md',
    command: ['false'],
    every: 1,
  }
  let pass = 0
  let told: [number, string][] = []
  let get = ((...args: Parameters<typeof g.get>) => {
    if (args[1]?.includes('monitor')) {
      if (pass == passes.length) stop.abort()
      else Object.assign(options, passes[pass++])
    }
    return g.get(...args)
  }) as typeof g.get
  await service(
    {
      graph: { ...g, get },
      report: (error) => {
        told.push([pass, (error as Error).message])
      },
    },
    options,
    stop.signal,
  )
  return told
}

let late = 'Monitor command gave no sample within 1 ms'

test('a late sample the next one makes up for is not reported', async () => {
  equal(await run(hangs, answers, hangs, answers), [])
})

test('a collector late twice in a row is reported once, naming its limit', async () => {
  equal(await run(hangs, hangs, hangs), [[2, late]])
})

test('a collector that fails is reported at once', async () => {
  equal(await run(breaks, hangs, answers), [[1, 'Monitor command exited 1: ']])
})
