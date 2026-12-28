// A script's nested read names its app with its space, as the Operator's
// code_mode writes it (bug c256c74b8b). The space is not joined in front of
// the app a second time, so the read reaches that app's rows. A pair that
// names two different spaces is refused as a top-level call refuses it.
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { evaluate } from '../../packages/code-mode/testing.ts'
import type { Env } from './env.ts'
import { directoryOf } from './directory.ts'
import { connector, fresh } from './probe.ts'
import { operatorContext, operatorRoster } from './operator-lent.ts'
import { operatorMemory } from '@yaks/operator/testing'
import { compiler } from '../../packages/esbuild/testing.ts'

let env!: Env
let k = await fresh({}, (e) => {
  env = Object.assign(e, { CODE_MODE: evaluate, ESBUILD: compiler() })
})
let owner = await k.account()
let agent = connector(k, owner.cookie)
let dir = directoryOf(env.STORE)
let space = (await dir.space(owner.name))!
let app = 'notes'
let body = 'written in the notes app'
await agent.answer('app_new', { slug: app, title: 'Notes', access: 'open' })
for (
  let [path, content] of [
    ['index.html', '<h1>Notes</h1>'],
    [
      'vocab.json',
      '{"$defs":{"note":{"properties":{"body":{"type":"string"}}}}}',
    ],
  ]
) await agent.tool('app_files', { app, op: 'write', path, content })
await agent.tool('app_deploy', { app })
await agent.tool('graph_apply', {
  app,
  entities: [{ entity: { eid: mint() }, note: { body } }],
})

let ctx = await operatorContext(env, { person: owner.person }, space, () => dir)
let tools = await operatorRoster(ctx, operatorMemory(), { space: space.eid })
let code = (script: string) =>
  tools.find((t) => t.name == 'code_mode')!.run({
    space: owner.name,
    app,
    script,
  }, {
    session: mint(),
    call: { entity: { eid: mint() }, call: { to: toolEid('code_mode') } },
    entries: () => Promise.resolve([]),
  })

test('a nested read names its app with its space, and reads its rows', async () => {
  let said = JSON.stringify(
    await code(
      `return await tools.yaks.graph_query({space: '${owner.name}', app: '${owner.name}/${app}', q: '.note'})`,
    ),
  )
  equal(said.includes('not found in space'), false, said)
  equal(said.includes(body), true, said)
})

test('a nested pair naming two spaces is refused as a top-level call refuses it', async () => {
  let said = JSON.stringify(
    await code(
      `return await tools.yaks.graph_query({space: 'elsewhere', app: '${owner.name}/${app}', q: '.note'})`,
    ),
  )
  equal(
    said.includes(`names space ${owner.name}, and space names elsewhere`),
    true,
    said,
  )
})
