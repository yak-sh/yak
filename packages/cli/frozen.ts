// The CLI inside a Node heap snapshot (./freeze.ts): loaded, its vocabulary
// built and a few reads already run, so a read with no server to ask starts
// with that done. It answers a command that only reads and succeeds, and
// prints nothing before it has. Every other line it leaves (exit LEFT), and
// the CLI runs it from its start (./line.ts).

import { deserialize, serialize, startupSnapshot } from 'node:v8'
import { readFileSync, writeFileSync, writeSync } from 'node:fs'
import process from 'node:process'
import type { Engine } from '@yaks/sql/engine'
import { resume } from '@yaks/process/self'
import { type Answers, recorded, replayed } from './rehearsal.ts'
import { LEFT, type Line } from './line.ts'
import { answer } from './routes.ts'
import { close } from './held.ts'

/** What a snapshot was made from. */
export type Made = {
  /** the config file it answers for */
  path: string
  /** the variables a command from the same runtime slot carries */
  env: Record<string, string>
}

/** The files a build rehearses with. */
export type Rehearsal = { config: string; answers: string }

// Reads of every shape a command draws: one entity, a list, data, a count.
let READS = [
  ['graph', 'show', 'T-1'],
  ['graph', 'show', 'T-1', '--json'],
  ['task', 'list'],
  ['graph', 'query', '.task'],
  ['graph', 'query', '.task .count'],
  ['graph', 'query', 'rehearsal'],
]

let rehearse = async (config: string, times: number) => {
  for (let i = 0; i < times; i++) {
    for (let read of READS) {
      let said = await answer(
        {
          argv: ['--config', config, ...read],
          cwd: process.cwd(),
          ms: 0,
          env: {},
        },
        config,
      )
      // Each read opens the graph, as each command does, and none stays open.
      await close()
      if (said?.code !== 0) {
        throw new Error(
          `rehearsing ${read.join(' ')}: ${JSON.stringify(said ?? 'left')}`,
        )
      }
    }
  }
}

// The line comes on stdin once the client knows this snapshot is current, and
// its answer goes back on stdout. No line means it is not.
let run = async (made: Made, lacked: string[]): Promise<number> => {
  let text = readFileSync(0, 'utf8')
  if (!text) return LEFT
  resume()
  Object.assign(process.env, made.env)
  let said = await answer(JSON.parse(text) as Line, made.path)
  if (!said || said.code || lacked.length) {
    // Why it left, for whoever runs a snapshot by hand: the client drops it.
    console.error('left', JSON.stringify({ said, lacked }))
    return LEFT
  }
  let bytes = new TextEncoder().encode(JSON.stringify(said))
  while (bytes.length) bytes = bytes.subarray(writeSync(1, bytes))
  return 0
}

/** The snapshot's program. Run by itself it records a rehearsal; run by the
 * snapshot's builder it rehearses with what was recorded; started from the
 * snapshot it answers a line. `engine` says which SQLite graphs open with, and
 * `lacked` names the modules asked for that the snapshot left out. */
export let frozen = async (
  made: Made,
  rehearsal: Rehearsal,
  node: Engine,
  engine: (engine: Engine) => void,
  lacked: string[],
): Promise<void> => {
  if (!startupSnapshot.isBuildingSnapshot()) {
    let answers: Answers = new Map()
    engine(recorded(node, answers))
    await rehearse(rehearsal.config, 1)
    writeFileSync(rehearsal.answers, serialize(answers))
    return
  }
  startupSnapshot.setDeserializeMainFunction(() => {
    run(made, lacked).catch((error) => {
      console.error(error)
      return LEFT
    }).then((code) => process.exit(code))
  })
  engine(replayed(deserialize(readFileSync(rehearsal.answers))))
  await rehearse(rehearsal.config, 3)
  engine(node)
  // What a rehearsal lacked is no fault of the command to come.
  console.error('rehearsal lacked', JSON.stringify([...new Set(lacked)]))
  lacked.length = 0
}
