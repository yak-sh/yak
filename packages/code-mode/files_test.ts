// A script's app files, read through `app_files` over files in memory.
import { equal, match, ok, test } from '@yaks/testing'
import { argsOf, type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { registry, runner, toolEid, toolsDoc } from '@yaks/tools'
import { spineDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { type Answer, HOSTED_LIMITS, tool } from './mod.ts'
import { evaluate } from './testing.ts'

let vocab = loadVocab([spineDoc, provenanceDoc, toolsDoc])
let g = graph({ vocab, storage: ram(vocab) })

// As many files as CrayonBloom has, more than a script has calls.
let held: Record<string, string> = Object.fromEntries(
  Array.from({ length: 96 }, (_, i) => [`part/${i}.ts`, `file ${i}`]),
)
let PER_CALL = 60
let asked: Record<string, unknown>[] = []
let files = {
  name: 'app_files',
  description: 'files',
  readOnly: true,
  inputSchema: { type: 'object', properties: {} },
  run: (call: Bundle): Bundle[] => {
    let args = argsOf(call)
    asked.push(args)
    let one = args.path as string
    let paths = (args.paths ?? []) as string[]
    let there = paths.filter((p) => p in held)
    return [{
      entity: { eid: mint() },
      output: {
        source: call.entity.eid,
        value: one ? { base64: btoa(held[one]) } : {
          files: there.slice(0, PER_CALL)
            .map((path) => ({ path, base64: btoa(held[path]) })),
          unread: [
            ...there.slice(PER_CALL).map((path) => ({ path, why: 'budget' })),
            ...paths.filter((p) => !(p in held))
              .map((path) => ({ path, why: 'missing' })),
          ],
        },
      },
    }]
  },
}
let tools = registry([{ name: 'yaks', tools: [files] }])
let code = tool(tools, runner(g, { tools }), evaluate, (_, s) => s, {
  files: {},
  limits: HOSTED_LIMITS,
})
let ran = async (script: string) => {
  asked = []
  let [out] = await code.run!(
    {
      entity: { eid: mint() },
      call: { to: toolEid('code_mode'), args: { script } },
    },
    g as never,
  ) as Bundle[]
  return (out.output as { value: Answer }).value
}

test('a script reads every file of a large app at once within its calls', async () => {
  let out = await ran(`
    let paths = ${JSON.stringify(Object.keys(held))};
    return Object.fromEntries(await Promise.all(paths.map(async (p) =>
      [p, await fs.readFile('/apps/bloom/' + p, 'utf8')])))`)
  equal(out.error, undefined)
  equal(out.value, held)
  equal(out.calls.length, 2)
})

test('a file missing from reads made together fails its own read alone', async () => {
  let out = await ran(`
    let all = await Promise.allSettled(['part/1.ts', 'gone.ts', 'part/1.ts']
      .map((p) => fs.readFile('/apps/bloom/' + p, 'utf8')));
    return all.map((r) => r.value ?? r.reason.message)`)
  equal(out.value, [
    'file 1',
    'ENOENT: no such file /apps/bloom/gone.ts',
    'file 1',
  ])
  equal(out.calls.length, 1)
})

test('reads made together in two apps are one call for each', async () => {
  let out = await ran(`
    return await Promise.all(['a/part/1.ts', 'b/part/2.ts', 'a/part/3.ts']
      .map((p) => fs.readFile('/apps/' + p, 'utf8')))`)
  equal(out.value, ['file 1', 'file 2', 'file 3'])
  equal(asked.map((a) => a.app), ['a', 'b'])
})

test('reads awaited in turn still meet the limit, which names the way past it', async () => {
  let out = await ran(`
    for (let i = 0; i < 96; i++) await fs.readFile('/apps/bloom/part/' + i + '.ts')`)
  equal(out.calls.length, HOSTED_LIMITS.calls)
  ok(out.error)
  match(out.error, /Promise\.all/)
})
