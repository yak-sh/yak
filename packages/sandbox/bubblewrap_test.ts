// A lent connection over a stand-in supervisor: a socket that answers each
// request with `value`, so no bubblewrap or systemd scope is started.
import { ok, test, throws } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import * as io from '@yaks/file/io'
import { sandboxProvider } from './bubblewrap.ts'
import { SandboxReleased } from './provider.ts'

let limits = { cpuQuota: 100, memoryMax: 64 * 1024 * 1024, tasksMax: 64 }

let lent = async () => {
  let dir = await io.makeTempDir({ prefix: 'sbx' })
  let control = `${dir}/w/control`
  await io.mkdir(control, { recursive: true })
  await io.writeTextFile(
    `${control}/config.json`,
    JSON.stringify({ limits, network: false, from: null, bwrap: [] }),
  )
  await io.writeTextFile(`${control}/ready`, '')
  let server = Deno.listen({
    transport: 'unix',
    path: `${control}/control.sock`,
  })
  let serving = (async () => {
    for await (let conn of server) {
      await conn.read(new Uint8Array(65536))
      await conn.write(new TextEncoder().encode('{"value":null}'))
      conn.close()
    }
  })()
  let { workspace } = await sandboxProvider({ dir, limits }).connect({
    id: 'w',
  })
  let stopped: Promise<void> | undefined
  let stop = () => stopped ??= (server.close(), serving.catch(() => {}))
  return { dir, workspace, stop }
}

test('a connection to a sandbox disposed under it is refused as released; one that only lost its supervisor fails', async () => {
  let o = await lent()
  try {
    await o.workspace.look('p')
    await o.stop()
    let lost = await throws(() => o.workspace.look('p'))
    ok(!(lost instanceof CallError))
    // Disposal marks it released, then moves its files to the archive.
    await io.writeTextFile(`${o.dir}/.w.released`, '')
    await io.remove(`${o.dir}/w`, { recursive: true })
    let released = await throws(() => o.workspace.look('p'), 'w was released')
    ok(released instanceof SandboxReleased && released instanceof CallError)
  } finally {
    await o.stop()
    await io.remove(o.dir, { recursive: true })
  }
})
