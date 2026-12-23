// A machine behind its tunnel, both ends in this process (not part of the
// published package): a host composed from the box's own packages behind its
// tunnel's filter, and the gateway that marks each request as the hosted end
// does.
import { mint } from '@yaks/graph'
import { compose } from '@yaks/cli/host'
import { cleanup } from '@yaks/testing'
import { HEADER } from './mod.ts'

/** The machine, opening `tools` to the Operator of its owner, the person
 * `ada`. `gateways` is the binding a platform reaches it through. */
export let machine = async (ada: string, tools: string[]) => {
  // The machine's own person, the persona its Operator's calls write as.
  let person = mint(), persona = mint()
  let config = {
    db: ':memory:',
    person,
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/doc',
      '@yaks/edge',
      '@yaks/process',
      '@yaks/persona',
      '@yaks/task',
      '@yaks/session',
      '@yaks/api',
      '@yaks/mcp',
      {
        use: '@yaks/tunnel',
        with: {
          callers: {
            operator: { routes: ['/mcp'], tools, persona, owner: ada },
          },
        },
      },
    ],
  }
  let box = await compose(config, ['graph', 'web'])
  cleanup(() => box.close())
  await box.graph.apply([
    { entity: { eid: person }, person: {}, doc: { title: 'Ada, at her box' } },
    { entity: { eid: persona }, persona: {}, doc: { title: 'the Operator' } },
  ], { trusted: true })
  let gateways = {
    get: () => ({
      fetch: (r: Request) => {
        let headers = new Headers(r.headers)
        headers.set(HEADER, '1')
        return box.handler!(new Request(r, { headers }))
      },
    }),
  }
  return { box, gateways, person, persona }
}
