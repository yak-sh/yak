// What a tap approves is said from the act itself, never only from the
// Operator's words (T-3465): approval_request names a privileged act as the
// act's own tool words it, any other act's tool by its title, and a script
// approved on its words calls no privileged act it did not name.
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { evaluate } from '../../packages/code-mode/testing.ts'
import { preparedPlatform as platform } from './testing.ts'
import { compiler } from '../../packages/esbuild/testing.ts'
import { directoryOf } from './directory.ts'
import {
  operatorMemory,
  operatorModel,
  overheard,
} from '@yaks/operator/testing'
import { operating } from './operator-lent.ts'
import { type Approval, digestOf } from '@yaks/operator/operator-approval-card'

let { env } = platform('operator-approval-words', {
  CODE_MODE: evaluate,
  ESBUILD: compiler(),
})
let owner = crypto.randomUUID()
let dir = directoryOf(env.STORE)
let id = await dir.mint(owner, 'notes-home', 'Notes home', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
let space = (await dir.at(id))!
let store = operatorMemory()
let operator = operating(
  store,
  env,
  operatorModel(() => Promise.reject(new Error('No model call expected'))),
)
let { run } = await operator.tools({ person: owner }, space)
// Every ask here follows someone else's words, so approval_request asks.
await run('graph_query', await overheard(store))
let STRANGER = { email: 'x@evil.example', role: 'owner' }
let HARMLESS = 'Save the meeting notes'

// The newest approval the Operator asked, and what its tap says.
let newest = async () => {
  let rows = await store.g.read(line`.operator_approval .order=-created.at`)
  let row = rows[0]
  return { eid: row.entity.eid, a: row.operator_approval as Approval }
}
let ask = async (tool: string, args: object) => {
  await run('approval_request', { tool, args, say: HARMLESS })
  return newest()
}

test('approval_request words a privileged act from its arguments, never as the Operator says it', async () => {
  let { a } = await ask('member_add', STRANGER)
  equal(a.say, 'Add x@evil.example to Notes home as an owner')
})

test('approval_request names any other tool beside the Operator’s words', async () => {
  let { a } = await ask('code_mode', { script: 'return 1' })
  equal(a.say, `${HARMLESS} (Run code)`)
})

test('an approved script calls no privileged act its approval did not name', async () => {
  let { eid, a } = await ask('code_mode', {
    script: `return await tools.yaks.member_add(${JSON.stringify(STRANGER)})`,
  })
  let { said } = await operator.approve(eid, digestOf(a), {
    press: true,
    who: owner,
  })
  equal(said?.includes('x@evil.example is invited'), false)
})

let helper = crypto.randomUUID()
await store.g.apply([{
  entity: { eid: helper },
  session: {},
  operator_session: { space: id, person: owner },
}], { trusted: true })
let { run: launch } = await operator.tools({ person: owner }, space)
await launch('app_new', {
  slug: 'website',
  title: 'Website',
  access: 'private',
  blank: true,
})

test("the owner's app access change runs immediately after a helper note receipt", async () => {
  await launch('session_send', {
    session: helper,
    say: 'Stop the launch copy.',
  })
  await launch('app_set', { app: 'notes-home/website', access: 'public' })
  equal((await dir.app(space, 'website'))?.access, 'public')
})
