// The platform's own ads as each network reports them, for the admin's Funnel
// (@yaks/visits/ad-report): today X's, read through the X Ads server an owner
// of the platform's space connected for everyone in a space of theirs, with
// that owner's sign-in. Meta's and Google's are read here beside it.
import { line } from '@yaks/query'
import type { AdReport } from '@yaks/visits/ad-report'
import { keptAds } from '@yaks/visits/kept-ads'
import { SERVER, xAds } from '@yaks/visits/x-ads'
import { pageServers } from './connected-mcp.ts'
import { meta } from './speaks.ts'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'

type Server = {
  owner?: string | { eid: string }
  space?: string | { eid: string }
  everyone?: boolean
  enabled?: boolean
}
let eid = (v?: string | { eid: string }) => typeof v == 'string' ? v : v?.eid

/** Each network's report; one that could not be read says why. */
export let adReports = async (
  env: Env,
  dir: Directory,
): Promise<AdReport[]> => {
  let store = meta(env)
  let [platform, rows] = await Promise.all([
    dir.platform(),
    store.query(
      line`.mcp_server.url=${SERVER}&.mcp_server.everyone=true&?trashed`,
    ),
  ])
  if (!platform) return []
  for (let row of rows) {
    let s = row.mcp_server as Server
    let owner = eid(s.owner), space = eid(s.space)
    if (row.trashed || s.enabled === false || !owner || !space) continue
    if (await dir.role(platform, owner) != 'owner') continue
    return [
      await keptAds(store, {
        network: 'x',
        title: 'X',
        key: `${row.entity.eid}|${owner}|${space}`,
        read: () => {
          let remote = pageServers(
            env,
            dir,
            { person: owner, role: 'owner' },
            space,
          )
          return xAds(async (name, args) => {
            let answer = await remote.call(`mcp:${row.entity.eid}`, name, args)
            if (answer.value?.isError) throw Error(`X Ads refused ${name}`)
            return JSON.parse(answer.text)
          }, env.CLOCK?.now())
        },
      }, env.CLOCK),
    ]
  }
  return []
}
