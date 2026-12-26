// Whom a child's signal reaches, with the kernel's kill recorded, not sent.
import { equal, test } from '@yaks/testing'
import process from 'node:process'
import { machine } from './machine.ts'
import { paths } from './run.ts'
import { fsp as disk } from '#platform'

test('TERM asks the child alone to finish, and KILL ends its whole group', async () => {
  let dir = await Deno.makeTempDir()
  let sent: unknown[] = []
  let kill = process.kill
  process.kill = (pid, signal) => {
    sent.push([pid, signal])
    return true
  }
  try {
    // The wrapper's pid, which names the group, then the child's.
    await disk.writeFile(paths('a', { dir }).pid, '100 101\n')
    let on = machine({ dir })
    await on.signal('a', 101, 'TERM')
    await on.signal('a', 101, 'KILL')
  } finally {
    process.kill = kill
    await Deno.remove(dir, { recursive: true })
  }
  equal(sent, [[101, 'SIGTERM'], [-100, 'SIGKILL']])
})
