/** Operations over stored records, each through its registered door over a
 * private populated graph (./operation-host.ts). Nothing runs a model or sends
 * anything: a builder's build is planned and not executed, mail goes to the
 * stash, and citations are of records, which Git has no part in. */
import { type Comp, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { observe } from '../packages/visualize/activity.ts'
import { edgeEid } from '@yaks/edge'
import { toolEid } from '@yaks/tools'
import { statements } from '@yaks/sql'
import { install } from '../packages/embedding/native.ts'
import { service } from '../packages/embedding/service.ts'
import { includes, open, timed } from './operation-host.ts'
import {
  PERSON,
  PERSONA,
  PROJECT,
  SESSION,
  TARGET,
} from './operation-corpus.ts'

let embedding = { embedder: { provider: 'hash' }, text: ['doc.title'] }

export let RECORD_NAMES = [
  'search',
  'design-new',
  'design-decide',
  'effect-retry',
  'effect-drop',
  'memory-source',
  'memory-around',
  'memory-target',
  'memory-thread',
  'memory-session',
  'connection-list',
  'connection-need',
  'mail-show',
  'mail-reply',
  'mail-send',
  'mail-check',
  'persona-sync-check',
  'persona-sync',
  'visualize-anatomy',
  'visualize-activity',
  'vector-check',
  'builder-build',
  'builder-supply',
  'builder-choose',
  'cites-check',
  'cites-verify',
].map((family) => `connector/${family}`)

export async function measure(args: string[] = []) {
  let box = await open([
    '@yaks/design',
    '@yaks/notify',
    '@yaks/blob',
    '@yaks/key',
    '@yaks/builders',
    '@yaks/file',
    '@yaks/git',
    '@yaks/visualize',
    { use: '@yaks/embedding', with: embedding },
    {
      use: '@yaks/mail',
      with: { sender: { via: 'stash' }, domain: 'operation.invalid' },
    },
  ])
  let { graph, host, dir, connector, op } = box
  // A page watching the box, so there is activity to answer with.
  let watching = observe(graph)
  try {
    let design = mint(), cited = mint(), citing = mint(), comment = mint()
    let builder = mint(), build = mint(), artifact = mint()
    let taken = mint(), other = mint()
    let repository = mint(), checkout = mint()
    let entries = [mint(), mint(), mint()]
    let cite = edgeEid(citing, 'cites', cited)
    await Deno.mkdir(`${dir}/main/.git`, { recursive: true })
    await graph.apply([
      {
        entity: { eid: design },
        design: {},
        proposed: {},
        doc: { title: 'Operation decision' },
        filed: { project: PROJECT },
      },
      ...entries.map((eid, i) => ({
        entity: { eid },
        entry: { session: SESSION },
        content: { body: `Operation context ${i}` },
        $actor: { by: PERSON, via: SESSION },
      })),
      {
        entity: { eid: comment },
        comment: { target: TARGET },
        doc: { title: 'Operation thread', body: 'Operation source words' },
        $actor: { by: PERSON, via: SESSION },
      },
      { entity: { eid: cited }, doc: { title: 'Cited record' } },
      { entity: { eid: citing }, doc: { title: 'Citing record' } },
      { entity: { eid: cite }, edge: { from: citing, to: cited }, cites: {} },
      {
        entity: { eid: toolEid('memory_source') },
        tool: { name: 'memory_source' },
      },
      {
        entity: { eid: builder },
        builder: {
          query: `$input .entity.eid=${TARGET}`,
          to: toolEid('memory_source'),
        },
        staged: {},
        content: { body: 'A local planning benchmark' },
      },
      {
        entity: { eid: build },
        build: { builder, match: JSON.stringify([TARGET]), variant: 'main' },
      },
      {
        entity: { eid: taken },
        built: { build, slot: 'retained' },
        chosen: {},
      },
      { entity: { eid: other }, built: { build, slot: 'retained' } },
      {
        entity: { eid: artifact },
        artifact: { address: 'kept-bytes', media_type: 'text/plain', size: 4 },
      },
      {
        entity: { eid: repository },
        repository: { common: `${dir}/main/.git` },
      },
      {
        entity: { eid: checkout },
        workspace: { root: `${dir}/main` },
        worktree: { repository, gitdir: `${dir}/main/.git` },
      },
      { entity: { eid: PROJECT }, repo: { repository } },
      { entity: { eid: PERSONA }, persona: { home: PROJECT } },
      { entity: { eid: PERSON }, email: { address: 'me@operation.invalid' } },
    ])
    install(statements(host.storage))
    await service(host, { ...embedding, batch: 4096 })

    let fresh = 0, effect = mint(), letter = mint()
    let words = (kind: string) => `operation ${kind} ${++fresh}`
    let said = '', planned = new Set<string>()
    let failed = async () => {
      effect = mint()
      await graph.apply([{
        entity: { eid: effect },
        effect: {
          handler: 'session_release',
          target: TARGET,
          comp: 'task',
          kind: 'created',
          state: 'failed',
          attempts: 3,
          error: 'isolated failure',
          at: new Date().toISOString(),
          generation: 0,
        },
      }], { trusted: true })
    }
    let arrived = async () => {
      letter = mint()
      await graph.apply([{
        entity: { eid: letter },
        mail: {
          message_id: `${letter}@operation.invalid`,
          from: 'sender@operation.invalid',
          to: 'me@operation.invalid',
        },
        doc: { title: 'Operation letter', body: 'Operation letter words' },
      }])
    }
    await arrived()
    // One connection already asked for, so listing never answers nothing.
    await connector('connection_need', {
      owner: PERSON,
      integration: 'operation-seeded',
      hosts: ['api.operation.invalid'],
      why: { does: 'Reads the operation records.' },
    })
    let row = async (eid: string) => (await graph.get([eid]))[0]
    let has = (...marks: string[]) => (text: string) => includes(text, ...marks)
    return await timed([
      op(
        'connector/search',
        () => ({ words: 'Operation', limit: 5 }),
        has('Operation'),
      ),
      op(
        'connector/design-new',
        () => ({
          title: said = words('design'),
          body: 'x',
          project: PROJECT,
        }),
        (text) => includes(text, said),
      ),
      op(
        'connector/design-decide',
        () => ({ design, verdict: 'approved' }),
        has('approved'),
        () => graph.apply([{ entity: { eid: design }, decided: null }]),
      ),
      op(
        'connector/effect-retry',
        () => ({ of: effect }),
        has('retried 1'),
        failed,
      ),
      op(
        'connector/effect-drop',
        () => ({ of: effect }),
        has('dropped 1'),
        failed,
      ),
      op(
        'connector/memory-source',
        () => ({ said: 'Operation source words', by: PERSON }),
        has('Operation thread'),
      ),
      op(
        'connector/memory-around',
        () => ({ id: entries[1], before: 1, after: 1 }),
        has('Operation context 0', 'Operation context 2'),
      ),
      op(
        'connector/memory-target',
        () => ({ id: comment }),
        has('Operation target'),
      ),
      op(
        'connector/memory-thread',
        () => ({ id: comment }),
        has('Operation source words'),
      ),
      op('connector/memory-session', () => ({ id: entries[1] }), has(SESSION)),
      op(
        'connector/connection-need',
        () => ({
          owner: PERSON,
          integration: said = `operation-${++fresh}`,
          hosts: ['api.operation.invalid'],
          title: 'Operation service',
          why: { does: 'Reads the operation records.' },
        }),
        (text) => includes(text, said),
      ),
      op(
        'connector/connection-list',
        () => ({ owner: PERSON }),
        has('operation-'),
      ),
      op(
        'connector/mail-show',
        () => ({ letter }),
        has('Operation letter words'),
      ),
      op(
        'connector/mail-reply',
        () => ({ letter, body: said = words('reply') }),
        (text) => includes(text, said),
        arrived,
      ),
      op(
        'connector/mail-send',
        () => ({
          to: 'other@operation.invalid',
          subject: said = words('subject'),
          body: 'x',
          from: 'me@operation.invalid',
        }),
        (text) => includes(text, said),
      ),
      op('connector/mail-check', () => ({}), has('sender')),
      op(
        'connector/persona-sync-check',
        () => ({ check: true }),
        has('write'),
        () =>
          graph.apply([{
            entity: { eid: PERSONA },
            doc: { body: words('persona') },
          }]),
      ),
      op(
        'connector/persona-sync',
        () => ({}),
        has('wrote'),
        () =>
          graph.apply([{
            entity: { eid: PERSONA },
            doc: { body: words('persona') },
          }]),
      ),
      op('connector/visualize-anatomy', () => ({}), has('@yaks/')),
      op(
        'connector/visualize-activity',
        () => ({ limit: 32 }),
        has('"name"'.replaceAll('"', '\\"')),
        () => graph.apply([{ entity: { eid: TARGET }, doc: { body: 'x' } }]),
      ),
      op('connector/vector-check', () => ({}), has('nothing to report')),
      op(
        'connector/builder-build',
        () => ({ builder, rebuild: true, limit: 1 }),
        async () => {
          let calls = (await graph.read(line`.build.builder=${builder}`))
            .map((b) => String((b.build as Comp).call))
          if (calls.every((call) => planned.has(call))) {
            throw new Error('nothing planned')
          }
          for (let call of calls) planned.add(call)
        },
      ),
      op(
        'connector/builder-supply',
        () => ({ builder, for: TARGET, slot: said = words('slot'), artifact }),
        async () => {
          let made = await graph.read(line`.built.slot=${said} ?chosen`)
          if (!made.length) throw new Error('nothing supplied')
        },
      ),
      op(
        'connector/builder-choose',
        () => ({ output: other }),
        async () => {
          if (!(await row(other)).chosen) throw new Error('nothing chosen')
        },
        () => graph.apply([{ entity: { eid: taken }, chosen: {} }]),
      ),
      op(
        'connector/cites-check',
        () => ({ of: citing }),
        has('never checked'),
        () => graph.apply([{ entity: { eid: cite }, verified: null }]),
      ),
      op(
        'connector/cites-verify',
        () => ({ cites: [cite] }),
        async () => {
          if (!(await row(cite)).verified) {
            throw new Error('citation not verified')
          }
        },
        () => graph.apply([{ entity: { eid: cite }, verified: null }]),
      ),
    ], args)
  } finally {
    watching.close()
    await box.close()
  }
}
if (import.meta.main) console.log(JSON.stringify(await measure(Deno.args)))
