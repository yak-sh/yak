import type { Relay } from '@yaks/browser/machine'
import {
  jittered,
  retried,
  unserved,
  untouched,
} from '@yaks/durable-object/resets'
import { MACHINE_BROWSER_PROTOCOL } from '@yaks/browser/machine-wire'
import { identityEid } from '@yaks/graph/identity'
import { sha256 } from '@yaks/graph/sha256'
import type { BrowserMachine } from '@yaks/platform/managed-browser-wire'
import type { RegisteredMachine } from '@yaks/spawn/machines'
import { builderOf, SPACE } from './build-door.ts'
import type { Directory, Space } from './directory.ts'
import type { Env } from './env.ts'

export let browserRelayed = (env: Env, machine: BrowserMachine): Relay => ({
  fetch: (req) => {
    let close = new URL(req.url).pathname == '/close'
    return retried(
      () => {
        req.signal.throwIfAborted()
        let relay: Relay = env.BROWSER_MACHINES!.getByName(machine.relay)
        return relay.fetch(
          new Request(req.url, {
            method: req.method,
            headers: req.headers,
            signal: req.signal,
          }),
        )
      },
      true,
      close ? unserved : untouched,
      jittered(env.CLOCK),
    )
  },
})

export let spaceMachines = async (env: Env, space: string) => {
  let response = await builderOf(env, space)(() =>
    new Request('https://builder/operator/machines', {
      headers: { 'x-yak-kernel': '1', [SPACE]: space },
    })
  )
  if (!response.ok) throw new Error('Could not read registered machines')
  return await response.json() as RegisteredMachine[]
}

let backend = (space: string, machine: RegisteredMachine): BrowserMachine => ({
  id: machine.id,
  relay: identityEid('machine_browser', [
    space,
    machine.id,
    machine.browser!.key_hash,
  ]),
})

let standing = (dir: Directory, space: Space, machine: RegisteredMachine) =>
  machine.browser &&
  dir.role(space, machine.browser.owner).then((role) => role == 'owner')

export let browserMachine = async (
  env: Env,
  dir: Directory,
  space: Space,
  held?: BrowserMachine,
) => {
  if (!env.BROWSER_MACHINES) return
  let machines = await spaceMachines(env, space.eid)
  for (let machine of machines) {
    if (held && machine.id != held.id || !await standing(dir, space, machine)) {
      continue
    }
    let picked = backend(space.eid, machine)
    if (!held || picked.relay == held.relay) return picked
  }
}

export let attachBrowserMachine = async (
  req: Request,
  env: Env,
  dir: Directory,
) => {
  let denied = () => new Response(null, { status: 404 })
  let query = new URL(req.url).searchParams
  let slug = query.get('space') ?? ''
  let id = query.get('machine') ?? ''
  let [protocol, credential, extra] =
    (req.headers.get('sec-websocket-protocol') ?? '')
      .split(',').map((item) => item.trim())
  if (
    !env.BROWSER_MACHINES || req.method != 'GET' ||
    req.headers.get('upgrade')?.toLowerCase() != 'websocket' ||
    protocol != MACHINE_BROWSER_PROTOCOL || extra !== undefined ||
    !credential || !/^[0-9a-f]{64}$/.test(credential) ||
    !/^[0-9a-f-]{36}$/.test(id) || !/^[a-z0-9-]{1,63}$/.test(slug)
  ) return denied()
  let space = await dir.space(slug)
  if (!space || space.trashed) return denied()
  let machines = await spaceMachines(env, space.eid)
  let match = machines.find((row) =>
    row.id == id && row.browser?.key_hash == sha256(credential)
  )
  if (!match || !await standing(dir, space, match)) return denied()
  return await browserRelayed(env, backend(space.eid, match)).fetch(
    new Request('https://machine-browser/attach', {
      headers: { upgrade: 'websocket' },
    }),
  )
}
