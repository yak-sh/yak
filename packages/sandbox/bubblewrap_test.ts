// A lent connection over a stand-in supervisor: a socket that answers each
// request with `value`, so no bubblewrap or systemd scope is started.
import { clock, equal, ok, test, throws } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import * as io from '@yaks/file/io'
import { layersUsed, mountOnce, sandboxProvider } from './bubblewrap.ts'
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

test('the layers in use are those of the sandboxes not yet released', async () => {
  let dir = await io.makeTempDir({ prefix: 'sbx' })
  try {
    for (let id of ['live', 'gone']) {
      await io.mkdir(`${dir}/${id}/control`, { recursive: true })
      let bwrap = ['--overlay-src', `/l/${id}.tree/files`, '--overlay', 'w']
        .concat('--ro-bind', `/l/${id}.git`, '/snapshot.git')
      await io.writeTextFile(
        `${dir}/${id}/control/config.json`,
        JSON.stringify({ bwrap }),
      )
    }
    await io.mkdir(`${dir}/.layers`)
    await io.mkdir(`${dir}/archiving`)
    await io.writeTextFile(`${dir}/.gone.released`, '')
    equal(await layersUsed(dir), ['/l/live.tree/files', '/l/live.git'])
  } finally {
    await io.remove(dir, { recursive: true })
  }
})

test('a slow supervisor is waited for, and an unanswered request says it timed out', async () => {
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
  let answer = async (conn: Deno.Conn, value: unknown) => {
    await conn.write(new TextEncoder().encode(JSON.stringify({ value })))
    conn.close()
  }
  // The next request, once the supervisor holds it.
  let taken = async () => {
    let conn = await server.accept()
    await conn.read(new Uint8Array(65536))
    return conn
  }
  let time = clock()
  try {
    let connecting = sandboxProvider({ dir, limits, clock: time })
      .connect({ id: 'w' })
    await answer(await taken(), null)
    let { workspace } = await connecting

    let reading = workspace.read('a.txt')
    let slow = await taken()
    await time.advance(5000)
    await answer(slow, btoa('hello'))
    equal(await reading, 'hello')

    // A status read behind commands that fill the sandbox's limits.
    let status = workspace.look('p')
    let starved = await taken()
    await time.advance(60_000)
    await answer(starved, { pid: 7 })
    equal(await status, { pid: 7 })

    let silent = throws(() => workspace.look('p'), 'gave no answer for look')
    let unanswered = await taken()
    unanswered.close()
    await silent

    let looking = throws(
      () => workspace.look('p'),
      'w did not answer look in 120 s',
    )
    let hung = await taken()
    await time.advance(120_000)
    await looking
    hung.close()
  } finally {
    server.close()
    await io.remove(dir, { recursive: true })
  }
})

let user = { uid: 7, gid: 8 }

test('the workspace overlay is mounted around the supervisor, and each command binds that mount', () => {
  let bwrap = ['bwrap', '--proc', '/proc', '--overlay-src', '/ba,se:1']
    .concat('--overlay', '/s/w', '/s/o', '/workspace', '--clearenv')
  let { around, each } = mountOnce(bwrap, '/s/o', user)
  equal(around.slice(-4), [
    '7',
    '8',
    'lowerdir=/ba\\,se\\:1,upperdir=/s/w,workdir=/s/o/work,userxattr',
    '/s/o/merged',
  ])
  equal(each, [
    ...['bwrap', '--proc', '/proc'],
    ...['--bind', '/s/o/merged', '/workspace', '--clearenv'],
  ])
})

test('a workspace with no layer under it is mounted by each command', () => {
  let bwrap = ['bwrap', '--bind', '/s/w', '/workspace']
  equal(mountOnce(bwrap, '/s/o', user), { around: [], each: bwrap })
})

test('connect asks again when the supervisor it met resets the connection', async () => {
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
  try {
    let connecting = sandboxProvider({ dir, limits }).connect({ id: 'w' })
    // Closed with the rest of its request unread, a socket resets.
    let dying = await server.accept()
    await dying.read(new Uint8Array(1))
    dying.close()
    let next = await server.accept()
    await next.read(new Uint8Array(65536))
    await next.write(new TextEncoder().encode('{"value":null}'))
    next.close()
    equal((await connecting).root, '/workspace')
  } finally {
    server.close()
    await io.remove(dir, { recursive: true })
  }
})
