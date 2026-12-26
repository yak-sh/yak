// Project the platform's declarations into trial input, without putting trial
// requests in the instructions or the tool schemas a sitting receives.
import { docs as results } from '@yaks/context/result-tools-vocab'
import { declared } from '@yaks/graph/vocab'
import type { Toolkit } from '@yaks/esbuild/toolkit'
import type { VocabFacet } from '@yaks/host'
import { chosen, type Config, facetsOf, used } from '@yaks/host/config'
import { entered } from '@yaks/host/documents'
import { memberDoc } from '@yaks/member/vocab'
import { shared } from '@yaks/operator/operator-work'
import { rosterOf } from '@yaks/store/store-roster'
import { type ToolDefinition, toolsSaid } from '@yaks/vocab/tools'
import { definition } from '@yaks/code-mode'
import { mailList } from '@yaks/mail/list-tool'

type Ask = { say: string; needs: string[] }
type Page = { slug: string; brief: string; asks?: Ask[] }
type Feature = { key: string; asks: readonly string[]; says?: string }

let feature = (
  key: string,
  asks?: readonly string[],
  says?: string,
): Feature => ({ key, asks: asks ?? [], ...says ? { says } : {} })

// The transport wrappers for these two definitions add I/O, not tool names.
let noCall = (): never => {
  throw new Error('recall lists tools without calling them')
}

let outside = () => [
  definition([]),
  mailList({ domain: 'yaks.app', space: {}, open: noCall }),
]

let tools = (
  connector: Config,
  stacks: Parameters<typeof rosterOf>[0]['stacks'],
  facets: Record<string, VocabFacet>,
) => {
  let plugTools = (connector.plugins ?? []).flatMap((plug) => {
    let named = facetsOf(plug)
    if (named && !named.includes('tools')) return []
    let plugin = used(plug)
    return toolsSaid(entered(facets[plugin], chosen(plug), plugin))
  })
  let stores = rosterOf({
    stacks,
    facets,
    shared,
    load: () => Promise.resolve(null),
  })
  let defs: Pick<ToolDefinition, 'name' | 'asks'>[] = [
    ...declared({ search: true }),
    ...plugTools,
    ...stores.tools(noCall),
    ...toolsSaid(results),
    ...outside(),
  ]
  return defs.map((d) => feature(`tool:${d.name}`, d.asks))
}

let options = (kind: string, component: string, prop: string): Feature[] => {
  let schema = memberDoc.$defs?.[component]?.properties?.[prop]
  let asks = schema?.asks as Record<string, string[]> | undefined
  return (schema?.enum ?? []).map((name) =>
    feature(`${kind}:${name}`, asks?.[String(name)])
  )
}

/** Trials count every listed tool, guide, toolkit package and part, plus the
 * permissions and custom roles declared in the membership vocabulary. */
export let catalogue = (
  kit: Toolkit,
  pages: Page[],
  ...roster: Parameters<typeof tools>
): { features: Feature[]; guideAsks: (Ask & { page: string })[] } => ({
  features: [
    ...tools(...roster),
    ...pages.map((p) => feature(`guide:${p.slug}`, [], p.brief)),
    ...kit.packages.map((p) => feature(`package:${p.name}`, p.asks, p.says)),
    ...(['ui', 'ux'] as const).flatMap((k) =>
      kit[k].map((name) => {
        let part = `@yaks/${k}/${name}`
        return feature(`part:${part}`, kit.partAsks?.[part])
      })
    ),
    ...options('ability', 'app_ability', 'act'),
    ...options('role', 'grant', 'access'),
    feature(
      'component:app_role',
      memberDoc.$defs?.app_role?.asks as string[] | undefined,
    ),
  ],
  guideAsks: pages.flatMap((p) =>
    (p.asks ?? []).map((a) => ({ ...a, page: p.slug }))
  ),
})
