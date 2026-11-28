// What retiring an MCP server erases: its OAuth client is found wherever the
// secret is kept, at either of a named secret's eids.

import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc } from '@yaks/kernel'
import { loadVocab } from '@yaks/vocab'
import { provisionalDoc } from '@yaks/effects'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { ramVault, secretEids, secrets, secretsDoc } from '@yaks/secrets'
import { clientSecret } from './clients.ts'
import { integrationEid } from './identity.ts'
import { connectionsDoc } from './mod.ts'
import { mcpIntegration, retirement } from './mcp-retirement.ts'

let vocab = loadVocab(
  [kernelDoc, edgeDoc, secretsDoc, provisionalDoc, connectionsDoc],
  [edgeKeywords],
)

let retired = async (at: (name: string) => string) => {
  let vault = ramVault()
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [secrets(vault, (b) => g.apply(b, { trusted: true }), vocab)],
  })
  let id = mint(), owner = mint(), name = mcpIntegration(id)
  await g.apply([
    {
      entity: { eid: integrationEid(name) },
      integration: { name, owner, client: name, hosts: ['mcp.example'] },
    },
    {
      entity: { eid: at(clientSecret(name)) },
      secret: { name: clientSecret(name), value: 'fixture client' },
    },
  ])
  let [kept] = await g.read(
    line`.secret.name=${clientSecret(name)}&.fields=entity.eid`,
  )
  let [plan] = await retirement(g, [{ id, owner }])
  return { kept: kept!.entity.eid, plan: plan! }
}

for (let [form, index] of [['identity', 0], ['label', 1]] as const) {
  test(`retiring a server erases its client kept at the ${form} eid`, async () => {
    let { kept, plan } = await retired((n) => secretEids(n)[index]!)
    assertEquals(plan.rows.includes(kept), true)
    assertEquals(plan.secrets.includes(kept), true)
    assertEquals(plan.removed, true)
  })
}
