import { equal, match, test, throws } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import { runs, type Trash } from './app-trash-tools.ts'

// An app's trash as the tools reach it, keeping what it was asked to do.
let bin = (app: object) => {
  let did: string[] = [], said: string[] = []
  let at = {
    space: { slug: 'ada' },
    app: { eid: 'a1', slug: 'notes', version: 1, ...app },
    who: { role: 'owner' },
  }
  let trash = {
    bin: () => Promise.resolve(at),
    discard: () => Promise.resolve(void did.push('discard')),
    restore: () => {
      did.push('restore')
      return Promise.resolve({ ...at.app, trashed: undefined })
    },
    sharedWords: () => Promise.resolve({}),
    requestErasure: () => {
      did.push('ask')
      return Promise.resolve('nothing has happened yet')
    },
  } as unknown as Trash
  let tools = runs({ site: {}, trash }, (out) => (said.push(out.text), []))
  let call = async (name: string, args: object = {}) => {
    await tools[name](
      { entity: { eid: 'call' }, call: { args } },
      undefined as unknown as Graph,
    )
    return said.at(-1)!
  }
  return { call, did }
}

test('app_delete bins a live app, and app_restore brings it back', async () => {
  let live = bin({})
  match(
    await live.call('app_delete'),
    /ada\/notes is in the trash\..*slug is free/,
  )
  await throws(() => live.call('app_restore'), 'is not in the trash')
  let gone = bin({ trashed: { at: '2000-01-01T00:00:00.000Z' } })
  match(await gone.call('app_delete'), /already in the trash.*app: 'a1'/)
  match(await gone.call('app_restore'), /ada\/notes is back: https/)
  equal([live.did, gone.did], [['discard'], ['restore']])
})

test('the retired forever argument trashes like any delete', async () => {
  let live = bin({})
  match(await live.call('app_delete', { forever: true }), /is in the trash/)
  equal(live.did, ['discard'])
})

test('the platform directory cannot be deleted', async () => {
  let held = bin({ store: 'yak/platform' })
  await throws(() => held.call('app_delete'), 'cannot be deleted')
  equal(held.did, [])
})

test('app_erase only asks, and only of an app already in the trash', async () => {
  let live = bin({})
  await throws(() => live.call('app_erase'), 'is not in the trash')
  let gone = bin({ trashed: { at: '2000-01-01T00:00:00.000Z' } })
  match(await gone.call('app_erase'), /nothing has happened yet/)
  equal([live.did, gone.did], [[], ['ask']])
})
