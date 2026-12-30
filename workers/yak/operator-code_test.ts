import { receive } from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import { equal, match, ok, test, until } from '@yaks/testing'
import type { Item, Request } from '@yaks/model'
import type { Comp } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import type { Evaluate } from '@yaks/code-mode'
import { stopAll } from '@yaks/session'
import { evaluate } from '../../packages/code-mode/testing.ts'
import { preparedPlatform as platform } from './testing.ts'
import { compiler } from '../../packages/esbuild/testing.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { callable, operatorMemory, operatorModel } from '@yaks/operator/testing'
import { operating } from './operator-lent.ts'
import { drain } from '@yaks/operator/operator-drain'
import { handleChannels } from './channels-host.ts'
import { rootOf, spacedAt } from '@yaks/operator/operator-root'

// A REPL's cells run in their own object, which the test evaluator stands in
// for, so the binding is never asked.
let REPLS = { idFromName: () => '', get: () => ({}) } as never
let { env } = platform('operator-code', {
  CODE_MODE: evaluate,
  ESBUILD: compiler(),
  REPLS,
})
let owner = crypto.randomUUID()
let dir = directoryOf(env.STORE)
let id = await dir.mint(owner, 'bulk-home', 'Bulk home', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
let space = (await dir.at(id))!
let store = operatorMemory()
let asked: Request[] = []
let answers: string[] = []
let PERSONAL = 'I use rainwater for my kitchen herbs'
let script = `
  await tools.yaks.app_new({slug:'bulk',title:'Bulk',blank:true});
  await tools.yaks.app_files({app:'bulk',files:[{path:'vocab.json',content:JSON.stringify({$defs:{bulk_note:{component:true,type:'object',properties:{body:{type:'string'}}}}})}]});
  await tools.yaks.app_deploy({app:'bulk', message:'Release the bulk update.'});
  await tools.yaks.graph_apply({bundles:[{entity:{eid:'$note'},bulk_note:{body:'written in bulk'}}]});
  let saved = await tools.yaks.memory_save({said:${JSON.stringify(PERSONAL)}});
  let recalled = await tools.yaks.memory_recall({ids:[saved.structuredContent.result[0].entity.eid]});
  if (!JSON.stringify(recalled).includes(${
  JSON.stringify(PERSONAL)
})) throw Error('missing memory');
  return await tools.yaks.graph_query({q:'.bulk_note'});
`
let call = (name: string, args: object): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
let say = (text: string): Item[] => [{ kind: 'assistant', text }]
let respond = (req: Request): Item[] => {
  asked.push(req)
  let fork = /fork of (?:the|this) conversation/.test(JSON.stringify(req.items))
  let last = req.items.at(-1)!
  if (!fork) {
    return req.items.some((i) => i.kind == 'result')
      ? say('On it.')
      : call('fork', { title: 'Create the app and write its first note' })
  }
  if (last.kind != 'result') {
    return call('code_mode', { search: 'app_new', limit: 1 })
  }
  answers.push(last.output)
  return answers.length == 1
    ? call('code_mode', { script })
    : answers.length == 2
    ? call('code_mode', { script: 'return 1', repl: 'new' })
    : say('Created the app and its first note.')
}
let operator = operating(
  store,
  env,
  operatorModel((req) =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: respond(req),
      cost: 0.001,
    }), { output: 32_000 }),
)
handleChannels(operator, env)
await receive(store, {
  space: space.eid,
  person: owner,
  channel: 'chat',
}, 'Create an app and write its first note.')
// Until its work is done: a slice of the clock ends a slow machine's turn early.
await drain(store, Infinity)
let root = rootOf(space.eid, owner)
let [fork] = await store.g.read(line`.spawned.parent=${root}`)
let calls = await store.g.read(line`.call.to=${toolEid('code_mode')} &*`)
let bulk = calls.find((b) => ((b.call as Comp).args as Comp)?.script == script)
let nested = await store.g.read(line`.call.source=${bulk!.entity.eid} &*`)

test('root and fork offer the same code mode; the fork discovers and runs connector tools in bulk', () => {
  let forked = asked.filter((r) =>
    /fork of (?:the|this) conversation/.test(JSON.stringify(r.items))
  )
  // Both may load and use code_mode.
  ok(callable(asked[0]).includes('code_mode'))
  ok(callable(forked[0]).includes('code_mode'))
  let sent = forked.find((r) => r.tools.some((t) => t.name == 'code_mode'))!
  ok(sent)
  ok(answers[0]?.includes('"app_new"'))
  let out = JSON.parse(
    answers[1].replace(/^From [^\n]+:\n/, '').replace(/\ntook [^\n]*$/, ''),
  )
  equal(out.error, undefined)
  equal(out.calls.length, 7)
  match(out.value, {
    structuredContent: {
      result: [{ bulk_note: { body: 'written in bulk' } }],
    },
  })
})

test('nested Operator calls keep their source and the fork writer', () => {
  equal(nested.length, 7)
  for (let b of nested) {
    equal((b.created as Comp).by, space.eid)
    equal((b.created as Comp).via, fork.entity.eid)
  }
})

test("an Operator turn's REPL and its cell are rows of the Operator's own store", async () => {
  let out = JSON.parse(
    answers[2].replace(/^From [^\n]+:\n/, '').replace(
      /\ntook [^\n]*$/,
      '',
    ),
  )
  equal(out.value, 1)
  let [repl] = await store.g.read(line`.entity.eid=${out.repl}&.repl`)
  ok(repl)
  let [cell] = await store.g.read(line`.cell.repl=${out.repl}&*`)
  match(cell, { cell: { script: 'return 1', answer: { value: 1 } } })
})

test('a memory saved in code mode belongs to the member whose fork saved it', async () => {
  let [saved] = await store.g.read('.memory&*')
  match(saved, { doc: { body: PERSONAL }, owner: { person: owner } })
})

test('the Operator gives its model row the limits its catalogue lists and uses its output allowance', async () => {
  await until(async () =>
    (await store.g.read('.model.context')).some((b) =>
      (b.model as Comp).context == 1000 && (b.model as Comp).output == 32_000
    )
  )
  ok(asked.length > 0)
  ok(asked.every((req) => req.tokens == 32_000))
})

// A stop between two of a script's writes: what is written stays, and the
// rest are never made.
let halted = operatorMemory()
let wrote = 0
let scriptEnd: Promise<unknown> | undefined
let interruptedCall = async () =>
  (await halted.g.read(
    line`.call.to=${toolEid('code_mode')}&.entry&.interrupted&*`,
  ))[0]
// The script goes on once its call is over, so a write the stop let through
// would be counted.
let stoppable: Evaluate = (modules, bridge, signal) => {
  let running = evaluate(modules, {
    ...bridge,
    call: async (...input) => {
      let answer = await bridge.call(...input)
      equal(answer.isError, undefined)
      if (++wrote == 2) {
        let [running] = await halted.g.read(
          line`.call.to=${toolEid('code_mode')}&.entry&*`,
        )
        await stopAll(
          halted.g,
          String((running.entry as Comp).session),
          owner,
        )
        await until(interruptedCall)
      }
      return answer
    },
  }, signal)
  scriptEnd = running.catch(() => {})
  return running
}
let halting = operating(
  halted,
  { ...env, CODE_MODE: stoppable },
  operatorModel((req) =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: call('code_mode', {
        script: `for (let i = 1; i <= 5; i++) {
          await tools.yaks.graph_apply({app:'bulk',
            bundles:[{bulk_note:{body:'stopped ' + i}}]})
        }`,
      }),
      cost: 0.001,
    }), { output: 32_000 }),
)
handleChannels(halting, env)
await receive(halted, {
  space: space.eid,
  person: owner,
  channel: 'chat',
}, 'Write five notes.')
await drain(halted, Infinity)
await scriptEnd
let cut = await interruptedCall()

test('a stop between two writes of a script leaves the rest unwritten', () => {
  equal(wrote, 2)
  equal((cut.interrupted as Comp).code, 'withdrawn')
})

// A restart under a script: its first nested call answers and nothing after
// it does, and the next incarnation of the Operator's object finds the call.
let lent = env
let restarted = async (script: string, env: Env = lent) => {
  let first = operatorMemory()
  let reached = false
  let left = Promise.withResolvers<never>()
  left.promise.catch(() => {})
  let asks = () =>
    operatorModel((req) => {
      let last = req.items.at(-1)!
      if (last.kind == 'result') heard.push(last.output)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: req.items.some((i) => i.kind == 'result')
          ? say('Looked.')
          : call('code_mode', { script }),
        cost: 0.001,
      })
    }, { output: 32_000 })
  let heard: string[] = []
  let hung: Evaluate = (modules, bridge, signal) =>
    evaluate(modules, {
      ...bridge,
      call: async (...input) => {
        equal((await bridge.call(...input)).isError, undefined)
        reached = true
        return await left.promise
      },
    }, signal)
  handleChannels(operating(first, { ...env, CODE_MODE: hung }, asks()), env)
  await receive(first, {
    space: space.eid,
    person: owner,
    channel: 'chat',
  }, 'Look at the bulk app.')
  void drain(first, Infinity)
  await until(() => reached)
  let next = operatorMemory(first.storage)
  spacedAt(next, space.eid)
  let runs = 0
  let counted: Evaluate = (...args) => (runs++, evaluate(...args))
  handleChannels(operating(next, { ...env, CODE_MODE: counted }, asks()), env)
  await drain(next, Infinity)
  let [asked] = await next.g.read(
    line`.call.to=${toolEid('code_mode')}&.entry&*`,
  )
  return { runs, heard: heard.join(), asked, left }
}
// Its first call reads a history, and it is given a browser for a word it only
// searches for, never launching one.
let looked = await restarted(
  `
  let past = await tools.yaks.app_files({app:'bulk',op:'history',path:'vocab.json'});
  await tools.yaks.app_files({app:'bulk',path:'vocab.json'});
  let named = /browser/.test(JSON.stringify(past));
  return 'looked ' + (await tools.yaks.graph_query({q:'.bulk_note'})).content.length + ' ' + named;
`,
  {
    ...env,
    BROWSER_SESSION: { fetch: () => Promise.reject(new Error('launched')) },
    SESSION_SECRET: 'a secret',
    ASSETS: {
      fetch: () => Promise.resolve(new Response('export default {}')),
    },
  } as unknown as Env,
)
let noted = await restarted(`
  await tools.yaks.graph_apply({app:'bulk',bundles:[{bulk_note:{body:'once'}}]});
  return 'noted';
`)

test('a script a restart cut off is run again when it had only read', () => {
  equal(looked.runs, 1)
  ok(looked.heard.includes('looked 1 false'), looked.heard)
  equal(looked.asked.interrupted, undefined)
})

test('a script a restart cut off after it wrote is not run again', () => {
  equal(noted.runs, 0)
  ok(noted.heard.includes('Tool execution was interrupted'), noted.heard)
  ok(noted.asked.interrupted)
})
looked.left.reject(new Error('the old object is gone'))
noted.left.reject(new Error('the old object is gone'))
