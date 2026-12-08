import { equal, test } from '@yaks/testing'
import { machinePool } from './machine-pool.ts'

let fixture = (initial = ['pilot.example']) => {
  let processes: {
    hosts: string[]
    extension?: string
    messages: string[]
    closed: boolean
    receive(data: string): void
    exit(reason?: 'extension'): void
  }[] = []
  let received: string[][] = []
  let ended: string[] = []
  let failed: string[] = []
  let pool = machinePool(
    2,
    (hosts, receive, exit, extension) => {
      let process = {
        hosts,
        extension,
        receive,
        exit,
        messages: [] as string[],
        closed: false,
      }
      processes.push(process)
      return {
        ready: () => true,
        send: (data) => process.messages.push(data),
        close: () => process.closed = true,
      }
    },
    (id, data) => received.push([id, data]),
    (id, reason) => {
      ended.push(id)
      if (reason == 'extension') failed.push(id)
    },
    initial,
  )
  return { pool, processes, received, ended, failed }
}

test('a blank Chromium is assigned once and replaced within capacity', () => {
  let { pool, processes, received, ended } = fixture()
  processes[0].receive('idle')
  equal(pool.start('first', ['pilot.example']), 'warm')
  pool.send('first', 'request')
  processes[0].receive('response')
  equal(processes[0].messages, ['request'])
  equal(received, [['first', 'response']])
  equal(pool.start('second', ['pilot.example']), 'warm')
  equal(processes.length, 2)
  pool.start('busy', ['pilot.example'])
  equal(ended, ['busy'])
  pool.close('first')
  equal(processes[0].closed, true)
  processes[0].exit()
  equal(processes.length, 3)
  equal(pool.start('third', ['pilot.example']), 'warm')
  pool.send('third', 'fresh')
  equal(processes[2].messages, ['fresh'])
  equal(processes[0].messages, ['request'])
})

test('a mismatched allowlist gets a fresh process and a disconnect closes the pool', () => {
  let { pool, processes } = fixture()
  equal(pool.start('other', ['different.example']), 'starting')
  equal(processes[0].closed, true)
  equal(processes[1].hosts, ['different.example'])
  processes[0].exit()
  equal(pool.start('same', ['different.example', 'different.example']), 'warm')
  pool.stop()
  equal(processes.map((process) => process.closed), [true, true, true])
  processes[1].exit()
  processes[2].exit()
  equal(processes.length, 3)
})

test('a run with an extension gets its own Chromium and leaves the spare warm', () => {
  let { pool, processes } = fixture()
  let build = 'https://yaks.app/extension.zip'
  equal(pool.start('panel', ['pilot.example'], build), 'starting')
  equal(processes.map(({ extension, closed }) => [extension, closed]), [
    [undefined, false],
    [build, false],
  ])
  equal(pool.start('next', ['pilot.example']), 'warm')
  equal(processes.length, 2)
})

test('an extension load failure frees its slot and tells the controller which run failed', () => {
  let { pool, processes, ended, failed } = fixture()
  let build = 'https://yaks.app/extension.zip'
  pool.start('panel', ['pilot.example'], build)
  processes[1].exit('extension')
  equal(ended, ['panel'])
  equal(failed, ['panel'])
  equal(pool.start('next', ['pilot.example']), 'warm')
})
