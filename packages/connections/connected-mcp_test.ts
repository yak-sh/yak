// A connected server's answer as its tool records it: words nobody here wrote,
// and its error as a refusal the server made.
import { equal, ok, test } from '@yaks/testing'
import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { connectionsDoc } from './vocab.ts'
import { ramVault, secrets, secretsDoc } from '@yaks/secrets'
import { provisionalDoc } from '@yaks/effects'
import { kernelDoc } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { edgeDoc } from '@yaks/edge'
import { mcpDoc } from '@yaks/mcp-client/vocab'
import { fixture } from '../mcp-client/testing.ts'
import { connectedServers } from './connected-mcp.ts'
import { remoteCommands, type Seat } from './mcp.ts'

let vocab = loadVocab([
  mcpDoc,
  connectionsDoc,
  secretsDoc,
  provisionalDoc,
  kernelDoc,
  provenanceDoc,
  edgeDoc,
])
let vault = ramVault(), person = mint(), machine = mint()
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [secrets(vault, (rows) => g.apply(rows, { trusted: true }), vocab)],
})
let server = fixture()
let lent = {
  graph: {
    read: g.read,
    apply: (rows: Bundle[]) => g.apply(rows, { trusted: true }),
  },
  vault,
  redirect: 'https://yaks.test/connections/callback',
  signIn: 'https://yaks.test/manage/connections',
  seat: () => Promise.resolve<Seat>('owns'),
  machine: () => Promise.resolve(server.fetcher),
  report: (e: unknown) => {
    throw e
  },
}
await g.apply([{ entity: { eid: person } }])
// A server on the person's machine, which the host's tunnel reaches.
await remoteCommands(person, lent, { fetch: server.fetcher })
  .configure({ name: 'Books', url: '/mcp', machine })

let { connectedTools } = connectedServers({
  ctxOf: () => lent as never,
  machine: () => Promise.resolve(server.fetcher),
})
let [tool] = await connectedTools({
  env: {},
  person,
  dir: {
    narrowedTo: () => Promise.resolve(null),
    seats: () => Promise.resolve([]),
  },
} as never)
let run = () =>
  Promise.resolve(tool.run!(
    { entity: { eid: mint() }, call: { args: { html: 'x' } } },
    g as never,
  )) as Promise<Bundle[]>
let answered = await run()
server.toolError()
let failed = await run()

test('a connected tool’s answer is heard, and its error is a refusal the server made', () => {
  for (let [said] of [answered, failed]) {
    ok(JSON.stringify(said.content).includes('https://example.test/mockup/1'))
  }
  equal([answered[0].heard, answered[0].refusal], [{}, undefined])
  equal([failed[0].heard, failed[0].refusal], [{}, { code: 'mcp_tool' }])
})
