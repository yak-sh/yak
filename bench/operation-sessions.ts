/** Session operations over a private graph whose model answers at once, in this
 * process (./operation-host.ts). The turns are real native ones; the figures
 * are what the box adds around a model, never a provider's latency. A wait is
 * of a session that already answered, so no figure times a race. `model list`
 * reads a catalogue from a `fetch` handed to it here: no request leaves. */
import { mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Model } from '@yaks/model'
import { stdout } from '@yaks/process/system'
import { seed } from '../packages/harness/agent.ts'
import { local } from '../packages/harness/local.ts'
import { hosted } from '../packages/harness/store.ts'
import { includes, open, timed } from './operation-host.ts'
import { PERSON } from './operation-corpus.ts'

let PROVIDER = 'operation-fixture'
let MODEL = 'operation-local'
let ANSWER = 'operation fixture answered'
let LISTED = 20

export let SESSION_NAMES = [
  'connector/session-list',
  'connector/session-peek',
  'connector/session-wait',
  'connector/session-brief',
  'connector/session-check',
  'connector/session-spawn',
  'connector/session-stop',
  'runner/session-new',
  'runner/session-send',
  'runner/session-cache',
  'runner/session-listen',
  'runner/model-list',
]

let answering = (finish: () => Promise<unknown>): Model => async () => {
  await finish()
  return {
    id: mint(),
    model: MODEL,
    items: [{ kind: 'assistant', text: ANSWER }],
  }
}

// The catalogue's wire, and a key for it, for the one call that reads them.
let catalogued = async (ask: () => Promise<string>): Promise<string> => {
  let wire = globalThis.fetch
  let key = Deno.env.get('OPENAI_API_KEY')
  globalThis.fetch = () =>
    Promise.resolve(
      Response.json({
        data: [{ id: 'operation-catalogued', context_length: 8192 }],
      }),
    )
  Deno.env.set('OPENAI_API_KEY', 'no-such-key')
  try {
    return await ask()
  } finally {
    globalThis.fetch = wire
    if (key == null) Deno.env.delete('OPENAI_API_KEY')
    else Deno.env.set('OPENAI_API_KEY', key)
  }
}

// What a listener says goes straight to stdout; the older code a paired run
// compares with says it through the console.
let heard = async (listen: () => Promise<unknown>): Promise<string> => {
  let write = stdout.writeSync
  let log = console.log
  let decoder = new TextDecoder()
  let said = ''
  stdout.writeSync = (bytes) => {
    said += decoder.decode(bytes, { stream: true })
    return bytes.length
  }
  console.log = (...words: unknown[]) => void (said += words.join(' ') + '\n')
  try {
    await listen()
  } finally {
    stdout.writeSync = write
    console.log = log
  }
  return said
}

export async function measure(args: string[] = []) {
  let box = await open([
    '@yaks/harness',
    '@yaks/spawn',
    '@yaks/model',
    '@yaks/blob',
    '@yaks/key',
    '@yaks/connections',
    '@yaks/mcp-client',
    '@yaks/openai',
    '@yaks/notify',
    { use: '@yaks/mail', with: { sender: { via: 'stash' } } },
  ])
  let { graph, host, op } = box
  let agent: Awaited<ReturnType<typeof local>> | undefined
  let task: string | undefined
  // A spawned run finishes its task, as an agent does before it settles.
  let model = answering(async () => {
    let due = task
    task = undefined
    if (due) await graph.apply([{ entity: { eid: due }, completed: {} }])
  })
  try {
    await graph.apply(seed({ provider: PROVIDER, model: MODEL }))
    agent = await local({
      h: hosted(host),
      provider: PROVIDER,
      name: MODEL,
      tools: [],
      model,
      providers: { [PROVIDER]: model },
      streaming: false,
    })
    let answered = async () => {
      let session = await agent!.start('Prepare a session')
      await agent!.idle(session)
      return session
    }
    let session = ''
    let fresh = async () => void (session = await answered())
    for (let i = 0; i < LISTED; i++) await fresh()
    let kept = session, count = 0, said = ''
    let words = (kind: string) => `operation ${kind} ${++count}`
    let has = (...marks: string[]) => (text: string) => includes(text, ...marks)
    let listed = op(
      'runner/model-list',
      () => ({ provider: 'openai' }),
      has('operation-catalogued'),
    )
    let listening = op(
      'runner/session-listen',
      () => ({ session, once: true, quiet: 0 }),
      has('Operation listener letter'),
      async () => {
        await fresh()
        let letter = mint()
        await graph.apply([{
          entity: { eid: letter },
          mail: {
            target: session,
            message_id: `${letter}@operation.invalid`,
            from: 'sender@operation.invalid',
          },
          deliver: { to: session },
          doc: { title: 'Operation listener letter', body: 'words' },
          $actor: { by: PERSON },
        }])
      },
    )
    return await timed([
      op('connector/session-list', () => ({}), has('status')),
      op('connector/session-peek', () => ({ session: kept }), has(ANSWER)),
      op('connector/session-wait', () => ({ session: kept }), has('settled')),
      op(
        'connector/session-brief',
        () => ({ session: kept, text: said = words('brief') }),
        (text) => includes(text, said),
      ),
      op('connector/session-check', () => ({}), has('transcript')),
      op(
        'connector/session-spawn',
        () => ({
          task,
          provider: identityEid('provider', [PROVIDER]),
          model: identityEid('model', [MODEL]),
          instruction: 'Answer',
          wait: true,
        }),
        has('settled'),
        async () => {
          task = mint()
          await graph.apply([{
            entity: { eid: task },
            task: {},
            doc: { title: words('task') },
          }])
        },
      ),
      op(
        'connector/session-stop',
        () => ({ session }),
        has('asked to stop'),
        // One with a task in hand is still at work, though its turn is over.
        async () => {
          await fresh()
          await graph.apply([{
            entity: { eid: mint() },
            task: {},
            doc: { title: words('held task') },
            claim: { session },
          }])
        },
      ),
      op(
        'runner/session-new',
        () => ({ prompt: words('prompt'), provider: PROVIDER, model: MODEL }),
        has(ANSWER),
      ),
      op(
        'runner/session-send',
        () => ({ session, text: words('message') }),
        has(ANSWER),
        fresh,
      ),
      op(
        'runner/session-cache',
        () => ({ session: kept, requests: true }),
        has('zero_cache_requests'),
      ),
      { ...listening, run: () => heard(async () => await listening.run()) },
      {
        ...listed,
        run: () => catalogued(async () => String(await listed.run())),
      },
    ], args)
  } finally {
    await agent?.close()
    await box.close()
  }
}
if (import.meta.main) console.log(JSON.stringify(await measure(Deno.args)))
