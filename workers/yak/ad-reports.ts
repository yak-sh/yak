// The platform's own ads as each network reports them, for the admin's Funnel
// (@yaks/visits/ad-report): today X's, read through the X Ads server an owner
// of the platform's space connected for everyone in a space of theirs, with
// that owner's sign-in. Meta's and Google's are read here beside it.
import { line } from '@yaks/query'
import type { AdReport } from '@yaks/visits/ad-report'
import { SERVER, xAds } from '@yaks/visits/x-ads'
import { pageServers } from './connected-mcp.ts'
import { ctxOf } from './connections.ts'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'

type Server = {
  owner?: string | { eid: string }
  space?: string | { eid: string }
  everyone?: boolean
  enabled?: boolean
}
let eid = (v?: string | { eid: string }) => typeof v == 'string' ? v : v?.eid

// How long a network is waited on before the page is drawn without it.
let WAIT = 12_000

/** Each network's report; one that could not be read says why. */
export let adReports = async (
  env: Env,
  dir: Directory,
): Promise<AdReport[]> => {
  let meta = await dir.platform()
  if (!meta) return []
  let rows = await ctxOf(env).graph.read(
    line`.mcp_server.url=${SERVER}&.mcp_server.everyone=true&?trashed&*`,
  )
  for (let row of rows) {
    let s = row.mcp_server as Server
    let owner = eid(s.owner), space = eid(s.space)
    if (row.trashed || s.enabled === false || !owner || !space) continue
    if (await dir.role(meta, owner) != 'owner') continue
    let remote = pageServers(env, dir, { person: owner, role: 'owner' }, space)
    let at = `mcp:${row.entity.eid}`
    let late: ReturnType<typeof setTimeout> | undefined
    try {
      return [
        await Promise.race([
          xAds(async (name, args) =>
            JSON.parse((await remote.call(at, name, args)).text)
          ),
          new Promise<never>((_, no) => {
            late = setTimeout(() => no(Error('X did not answer in time')), WAIT)
          }),
        ]),
      ]
    } catch (e) {
      return [{
        network: 'x',
        title: 'X',
        at: new Date().toISOString(),
        ads: [],
        failed: `X's numbers could not be read: ${
          e instanceof Error ? e.message : String(e)
        }`,
      }]
    } finally {
      clearTimeout(late)
    }
  }
  return []
}
