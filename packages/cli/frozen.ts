// The CLI inside a Node heap snapshot (./freeze.ts): loaded, its vocabulary
// built and a few reads already run, so a read with no server to ask starts
// with that done. It answers a command that only reads and succeeds, and
// prints nothing before it has. Every other line it leaves (exit LEFT), and
// the shim that started it (bin/install) goes on as if there were none.

import { deserialize, serialize, startupSnapshot } from 'node:v8'
import { readFileSync, writeFileSync, writeSync } from 'node:fs'
import process from 'node:process'
import { isatty } from 'node:tty'
import type { Engine } from '@yaks/sql/engine'
import { resume } from '@yaks/process/self'
import { type Answers, recorded, replayed } from './rehearsal.ts'
import { LEFT, lineOf } from './line.ts'
import { unedited } from './kept.ts'
import { answer } from './routes.ts'
import { close } from './held.ts'
import { implied, read } from './config.ts'
import { lend } from './declarations.ts'

/** What a snapshot was made from. */
export type Made = {
  /** the config file it answers for */
  path: string
  /** what that file said */
  text: string
  /** the commit it was built at */
  commit: string
  /** the variables a command from the same runtime slot carries */
  env: Record<string, string>
}

/** The files a build rehearses with. */
export type Rehearsal = {
  config: string
  answers: string
  /** the config's declarations (./declarations.ts), as JSON */
  declared: string
}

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

// Said to the caller's own terminal or pipe. The shim gives stderr as 3 and
// drops 2, where Node says what went wrong with a snapshot it could not start.
let print = (fd: 1 | 2, text: string) => {
  let bytes = new TextEncoder().encode(text + '\n')
  while (bytes.length) {
    try {
      bytes = bytes.subarray(writeSync(fd == 1 ? 1 : 3, bytes))
    } catch (error) {
      let { code } = error as { code?: string }
      // Whoever was reading has read enough (`yak task list | head`).
      if (code == 'EPIPE') return
      if (code != 'EAGAIN') throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1)
    }
  }
}

// Whether this snapshot is still of the checkout and the config. Git's status
// of the checkout comes on stdin, asked for while the snapshot started.
let current = ({ commit, path, text }: Made): boolean =>
  unedited(readFileSync(0, 'utf8')) == commit &&
  readFileSync(path, 'utf8') == text

let run = async (made: Made, lacked: string[]): Promise<number> => {
  if (!current(made)) return LEFT
  resume()
  let env = (name: string) => process.env[name] || undefined
  let line = lineOf(
    process.argv.slice(2),
    process.cwd(),
    env,
    isatty(1) && !env('NO_COLOR') ? process.stdout.columns || 80 : undefined,
  )
  Object.assign(process.env, made.env)
  let answered = await answer(line, made.path)
  if (!answered || answered.code || lacked.length) {
    // Why it left, for whoever runs a snapshot by hand: the shim drops it.
    console.error('left', JSON.stringify({ answered, lacked }))
    return LEFT
  }
  for (let [fd, text] of answered.said) print(fd, text)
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
  // Deriving them here would leave every source it read, and a vocabulary no
  // graph uses, in the snapshot.
  lend(
    implied(read(rehearsal.config)),
    JSON.parse(readFileSync(rehearsal.declared, 'utf8')),
  )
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
