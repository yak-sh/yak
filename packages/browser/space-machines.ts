// The browser machines a space's owners registered: which one a run uses, and
// the socket a machine attaches through. The host lends the space's machines
// and the objects that relay to them.
import type { Clock } from '@yaks/fp'
import { jittered, retried, unserved } from '@yaks/durable-object/resets'
import { identityEid } from '@yaks/graph/identity'
import { sha256 } from '@yaks/graph/sha256'
import type { Directory as Whole } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import type { Relay } from './machine.ts'
import { MACHINE_BROWSER_PROTOCOL } from './machine-wire.ts'
import type { BrowserMachine } from './managed-wire.ts'

/** A machine registered to a space (@yaks/spawn/machines), by shape. */
export type SpaceMachine = {
  id: string
  browser?: { owner: string; key_hash: string } | null
}

export type MachineEnv = {
  CLOCK?: Clock
  BROWSER_MACHINES?: { getByName(name: string): Relay }
}

type Directory = Pick<Whole, 'role' | 'space'>
type Machines<E> = (env: E, space: string) => Promise<SpaceMachine[]>

export let browserRelayed = (
  env: MachineEnv,
  machine: BrowserMachine,
): Relay => ({
  fetch: (req) => {
    let send = () => {
      req.signal.throwIfAborted()
      let relay: Relay = env.BROWSER_MACHINES!.getByName(machine.relay)
      return relay.fetch(
        new Request(req.url, {
          method: req.method,
          headers: req.headers,
          signal: req.signal,
        }),
      )
    }
    return new URL(req.url).pathname == '/close'
      ? retried(send, true, unserved, jittered(env.CLOCK))
      : send()
  },
})

let backend = (space: string, machine: SpaceMachine): BrowserMachine => ({
  id: machine.id,
  relay: identityEid('machine_browser', [
    space,
    machine.id,
    machine.browser!.key_hash,
  ]),
})

let standing = (dir: Directory, space: Space, machine: SpaceMachine) =>
  machine.browser &&
  dir.role(space, machine.browser.owner).then((role) => role == 'owner')

/** The space's machine a run uses: any whose owner still owns the space, or the
 * one the run holds. */
export let browserMachine =
  <E extends MachineEnv>(machinesOf: Machines<E>) =>
  async (
    env: E,
    dir: Directory,
    space: Space,
    held?: BrowserMachine,
  ): Promise<BrowserMachine | undefined> => {
    if (!env.BROWSER_MACHINES) return
    let machines = await machinesOf(env, space.eid)
    for (let machine of machines) {
      if (
        held && machine.id != held.id || !await standing(dir, space, machine)
      ) {
        continue
      }
      let picked = backend(space.eid, machine)
      if (!held || picked.relay == held.relay) return picked
    }
  }

/** A machine's own socket, let in by the key it was registered with. */
export let attachBrowserMachine =
  <E extends MachineEnv>(machinesOf: Machines<E>) =>
  async (
    req: Request,
    env: E,
    dir: Directory,
  ): Promise<Response> => {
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
    let machines = await machinesOf(env, space.eid)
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
