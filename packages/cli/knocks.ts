// A remote host holds news for the local session that asked it to. The
// session's remote addresses are kept here so graph tools can collect that
// news beside their own replies, including across CLI invocations.
import * as disk from '@yaks/file/io'
import { sha256 } from '@yaks/graph/sha256'
import { forwarded } from './account-forward.ts'
import { VIA } from './rpc.ts'
import { stateDir, tokenFor } from './store.ts'

type Route = { url: string; as?: string; config?: string }
type Site = Route & { via: string; state?: string }
type Knock = { id: string; line: string }

let directory = (via: string, state = stateDir()) =>
  `${state}/knocks/${sha256(via)}`

/** Remember the host that owes a local session news. No credential is kept. */
export let expectKnocks = ({ via, state, ...route }: Site): void => {
  let dir = directory(via, state)
  let path = `${dir}/${sha256(JSON.stringify(route))}.json`
  let temp = `${path}.${crypto.randomUUID()}`
  disk.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    disk.writeTextFileSync(temp, JSON.stringify(route), { mode: 0o600 })
    disk.renameSync(temp, path)
  } catch (error) {
    try {
      disk.removeSync(temp)
    } catch (cleanup) {
      if (!(cleanup instanceof disk.errors.NotFound)) {
        throw new AggregateError(
          [error, cleanup],
          'Saving a remote knock route failed',
        )
      }
    }
    throw error
  }
}

let sources = (via: string, state?: string): Route[] => {
  let dir = directory(via, state)
  try {
    return [...disk.readDirSync(dir)].flatMap(({ name, isFile }) =>
      isFile && /^[a-f0-9]{64}\.json$/.test(name)
        ? [JSON.parse(disk.readTextFileSync(`${dir}/${name}`)) as Route]
        : []
    )
  } catch (error) {
    if (error instanceof disk.errors.NotFound) return []
    throw error
  }
}

let door = async ({ url, via, as, config, state }: Site) => {
  let at = new URL('/mcp?knocks=1', url)
  let token = await tokenFor(at.origin, state, { as, config, agent: true })
  if (!token) return
  return async (knocks?: string[]) => {
    let request = forwarded(at.href, token, false, {
      method: knocks ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        [VIA]: via,
        ...(knocks ? { 'content-type': 'application/json' } : {}),
      },
      ...(knocks ? { body: JSON.stringify({ knocks }) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    })
    let response = await fetch(request.url, request.init)
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`Remote knocks returned HTTP ${response.status}`)
    }
    return response
  }
}

/** The remote notices owed on this tool result. A host only forgets a notice
 * after the local result carrying it has been sent. */
export let remoteKnocks = async (
  via: string | undefined,
  report: (error: unknown) => void,
  state?: string,
): Promise<{ line: string; said: () => Promise<void> } | undefined> => {
  if (!via) return
  let routes: Route[]
  try {
    routes = sources(via, state)
  } catch (error) {
    report(error)
    return
  }
  let received = await Promise.all(routes.map(async (route) => {
    try {
      let request = await door({ ...route, via, state })
      if (!request) return
      let { knocks } = await (await request()).json() as { knocks: Knock[] }
      if (!knocks.length) return
      return {
        line: knocks.map((knock) => knock.line).join('\n'),
        said: async () => {
          let response = await request(knocks.map((knock) => knock.id))
          await response.body?.cancel()
        },
      }
    } catch (error) {
      report(error)
    }
  }))
  let owed = received.flatMap((notice) => notice ? [notice] : [])
  if (!owed.length) return
  return {
    line: owed.map(({ line }) => line).join('\n'),
    said: async () => {
      await Promise.all(owed.map(({ said }) => said().catch(report)))
    },
  }
}
