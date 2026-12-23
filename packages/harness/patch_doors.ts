// What landing a patch (./patch_land.ts) does on this host: Git in the lander's
// checkout, a sandbox for the patch's tests, and the host's own tools.
import * as io from '@yaks/file/io'
import { mint } from '@yaks/graph'
import { run } from '@yaks/git/land'
import type { Host } from '@yaks/host'
import { settle } from '@yaks/machine'
import { actorOf } from '@yaks/session'
import { answerOf, faultOf, toolEid } from '@yaks/tools/result'
import { valueIn } from '@yaks/tools/value'
import type { Isolation } from './isolated.ts'
import type { Doors } from './patch_land.ts'

// A patch's tests that run longer than this are a model's to look at.
let TESTING = 10 * 60_000

let quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`
let body = (b: Record<string, unknown>) =>
  String((b.content as { body?: string } | undefined)?.body ?? '')

export let outsideDoors = (
  host: Host,
  isolation: Promise<Isolation>,
): Pick<Doors, 'git' | 'apply' | 'check' | 'call'> => ({
  git: run,
  apply: async (cwd, diff) => {
    let dir = await io.makeTempDir({ prefix: 'yak-patch-' })
    try {
      await io.writeTextFile(`${dir}/patch.diff`, diff)
      return await run(
        ['apply', '--index', '--binary', `${dir}/patch.diff`],
        cwd,
      )
    } finally {
      await io.remove(dir, { recursive: true })
    }
  },
  check: async (from, diff, paths) => {
    let { sandbox, check } = await isolation
    if (!sandbox?.request || !check) {
      return { ok: false, said: 'This host has no sandbox to test it in.' }
    }
    let at = { id: mint(), from }
    try {
      let { workspace } = await sandbox.request(at)
      await workspace.write('/workspace/.git/patch.diff', diff)
      let id = await workspace.start(
        `git apply --binary .git/patch.diff && ${check} ${
          paths.map(quote).join(' ')
        }`,
        '/workspace',
      )
      let proc = await settle(workspace, id, { ms: TESTING })
      let said = (await workspace.tail(id, 80)).join('\n')
      return proc?.exit
        ? { ok: proc.exit.code === 0, said }
        : { ok: false, said: `Its tests were still running.\n${said}` }
    } finally {
      await sandbox.dispose(at)
    }
  },
  call: async (lander, tool, args) => {
    await host.runner.ensure([tool])
    let eid = mint()
    let by = await actorOf(host.graph, lander)
    let landed = await host.runner.call({
      entity: { eid },
      call: { to: toolEid(tool), args },
      $actor: { ...by ? { by } : {}, via: lander },
    })
    let fault = faultOf(landed, eid)
    if (fault) {
      return { failed: true, said: body(fault) || `${tool} failed` }
    }
    let answer = answerOf(landed, eid)
    return {
      said: answer.map(body).filter(Boolean).join('\n'),
      value: valueIn(answer),
    }
  },
})
