// T-7673 box contraction: how a connection stands is computed from its
// credential and marks, and nothing reads connection.status. Run once every
// process on old code has exited; their writes are the only ones to the
// column. Usage: deno run -A bin/drop-connection-status.ts <db> [--live]
import { open } from '../packages/sqlite/db.ts'
import { unseat } from '../packages/sqlite/follow.ts'
import { columns } from '../packages/sqlite/physical.ts'
let path = Deno.args[0]
if (!path || !path.startsWith('/')) throw new Error('Name existing database')
await Deno.stat(path)
if (
  path == `${Deno.env.get('HOME')}/.yak/yak.db` && !Deno.args.includes('--live')
) throw new Error('Live requires --live')
let d = open(path)
try {
  let before = columns(d, 'connection')
  let t = performance.now()
  unseat(d, [['connection', 'status']])
  console.log(JSON.stringify({
    before,
    after: columns(d, 'connection'),
    ms: Math.round(performance.now() - t),
  }))
} finally {
  d.close()
}
