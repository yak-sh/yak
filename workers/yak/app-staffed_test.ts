// An app's store and the directory run none of their effects, whichever workers'
// bells a deploy binds, and the kernel has the code of those the workers relay.
import { equal, test, until } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/guard'
import type { Event } from '@yaks/effects'
import { KIND } from '@yaks/durable-object/kind'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { effectsIn } from '@yaks/vocab'
import { within } from '@yaks/workerd/defects'
import { bells } from './config.ts'
import { appStore, storeName } from './directory.ts'
import { directoryRelay } from './directory-relay.ts'
import { meta as speaks } from './speaks.ts'
import type { Env } from './env.ts'
import { Store } from './graph.ts'
import {
  preparedPlatform,
  seeded,
  signedPlatform as platform,
  state,
} from './testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'
import { appVocab, platformVocab } from './vocab.ts'

// The declared effects an app's store over `bound` has the code of. What arms
// its own alarm observes its commits and is no effect.
let declared = new Set(effectsIn(appVocab({}).docs).map((e) => e.name))
let handled = async (bound: Partial<Env>) => {
  await using p = platform(bound)
  let { space, app } = await seeded(p.env, 'private')
  let answer = await appStore(p.env.STORE, space, app, p.env)(
    '/query?q=.doc%26.limit=1',
    {},
    ADA_OWNS,
  )
  equal(answer.status, 200, await answer.text())
  let store = new Store(p.states.get(storeName(space, app))!, p.env)
  await store.door
  return store.anatomy().effects.filter((e) => e.bound && e.handler)
    .map((e) => e.name).filter((name) => declared.has(name)).sort()
}
let bell = { fetch: () => Promise.resolve(new Response(null, { status: 202 })) }

test("an app's store registers no handler of its own", async () => {
  equal(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, undefined])),
    ),
    [],
  )
  equal(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, bell])),
    ),
    [],
  )
})

test('a run whose bell is missing stays owed, and the ring for it is reported', async () => {
  let rows: Bundle[] = []
  let ERRORS = {
    send: (batch: Bundle[]) => Promise.resolve(void rows.push(...batch)),
  } as unknown as Env['ERRORS']
  await using p = platform({ STEPS: undefined, ERRORS })
  let owed = await within(p.env, { request: 'test' }, async () => {
    let { space, app } = await seeded(p.env, 'private')
    let store = metaOf(appStore(p.env.STORE, space, app, p.env), KERNEL)
    return await store.query('.effect.handler=builder_install' as never, {
      trusted: true,
      live: true,
    })
  })
  equal(owed.map((b) => (b.effect as { state: string }).state), ['pending'])
  await until(
    () =>
      rows.some((row) =>
        String((row.exception as { value?: string } | undefined)?.value)
          .includes('no Worker is bound for the worker steps')
      ),
    { label: 'the failed ring reported' },
  )
})

// The deployed directory, for the cases about it.
let directory = preparedPlatform('directory staff')

test('a directory registers no handler of its own', async () => {
  // The declared effects a directory over `bound` has the code of. What arms its
  // own alarm observes its commits and is no effect.
  let declared = new Set(effectsIn(platformVocab().docs).map((e) => e.name))
  let handled = async (bound: object) => {
    let store = new Store(
      state(PLATFORM_STORE),
      { ...directory.env, ...bound } as Env,
    )
    let answer = await store.fetch(
      new Request('http://store/query?q=.space%26.limit=1', {
        headers: {
          'x-store': PLATFORM_STORE,
          [KIND]: 'directory',
          'x-yak-kernel': '1',
        },
      }),
    )
    await answer.body?.cancel()
    return store.anatomy().effects.filter((e) => e.bound && e.handler)
      .map((e) => e.name).filter((name) => declared.has(name)).sort()
  }
  let bell = {
    fetch: () => Promise.resolve(new Response(null, { status: 202 })),
  }
  equal(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, undefined])),
    ),
    [],
  )
  equal(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, bell])),
    ),
    [],
  )
})

test('the kernel has the code of each effect the workers relay', async () => {
  let at = (eid: string): Event => ({
    kind: 'created',
    entity: { eid },
    name: '',
    at: new Date().toISOString(),
  })
  let relay = directoryRelay(directory.env)
  let failed: string[] = []
  for (
    let name of [
      'sign_up',
      'operator_funds',
      'issue_plan_invoice',
      'reward_referral',
      'badge_referral_update',
      'app_feedback',
      'support_reply',
      'support_title',
      'chat_dm_arrived',
      'chat_linked',
      'attribute_writes',
      'notify_trash',
      'make_sample',
      'clear_sample',
      'clear_face_templates',
      'sweep_install',
      'remind_gallery',
      'member_letter_prove',
      'member_letter_send',
      'outreach_write',
      'outreach_read',
      'report_refusals',
      'push_receipts',
      'forget_replays',
      'embed_texts',
    ]
  ) {
    let { error } = await relay.effect(name, at(crypto.randomUUID()), false)
    if (error) failed.push(`${name}: ${error.message}`)
  }
  equal(failed, [])
})

test("the directory's bookkeeping door clears a value and keeps no copy", async () => {
  let eid = crypto.randomUUID(),
    said = { id: 'm1', text: 'hello', author: { id: 'u' } }
  await speaks(directory.env).apply([{
    entity: { eid },
    chat_dm: { via: 'none', account: 'u', said },
  }], KERNEL)
  let [held] = await speaks(directory.env).query(
    line`.entity.eid=${eid}&.chat_dm`,
    {
      trusted: true,
      live: true,
    },
  )
  await speaks(directory.env).book!([{
    entity: { eid },
    chat_dm: { said: null },
    $was: {
      chat_dm: { said: token((held.chat_dm as { said: unknown }).said) },
    },
  }])
  let [now] = await speaks(directory.env).query(
    line`.entity.eid=${eid}&.chat_dm`,
    {
      trusted: true,
      live: true,
    },
  )
  equal(!!(now.chat_dm as { said?: unknown }).said, false)
  equal(await speaks(directory.env).trash!([eid]), [])
  await directory.settled()
})
