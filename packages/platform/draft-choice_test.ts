import { equal, test, throws } from '@yaks/testing'
import { commandRef } from '@yaks/tools/errors'
import { deployDraftRefusal, memberRelease } from './draft-choice.ts'

let app: { slug: string; version: number | null } = {
  slug: 'notes',
  version: 1,
}
let retry = (draft: string) => commandRef('app_deploy', { app: 'notes', draft })
// What a deploy naming `asked` is told, given the app's open drafts and the
// version that released `asked`, if one did.
let refused = (
  asked: string,
  drafts: string[],
  released: number | null,
  live = app,
) => {
  let { summary, detail } = deployDraftRefusal(
    live,
    asked,
    drafts.map((eid) => ({ eid, at: null })),
    released,
    retry,
  )
  return [summary, detail]
}

let REDRAFT = 'To change the app again, write the change with app_files ' +
  'first, without draft: its answer names the new draft, and app_deploy ' +
  'with that id releases it.'

test('a deploy naming no open draft says what is live and how to write one', () => {
  equal(refused('null', [], null), [
    'There are no open drafts for notes. The live version is v1.',
    REDRAFT,
  ])
  equal(
    refused('null', [], null, { ...app, version: null })[0],
    'There are no open drafts for notes. The app has no live version yet.',
  )
})

test('a deploy naming the draft the live version released says its change is live', () => {
  equal(refused('d1', [], 1), [
    'Draft d1 of notes was released as v1, the live version, so its ' +
    'change is already live. A release closes its draft: nothing more is ' +
    'written to it or released from it.',
    `There are no open drafts, so nothing waits to release. ${REDRAFT}`,
  ])
})

test('a deploy naming a closed draft names its replacement and the call that releases it', () => {
  equal(
    refused('d1', ['d2'], 1)[1],
    'The current draft is d2. To release it, call:\n' + retry('d2').text,
  )
  equal(
    refused('d1', ['d2', 'd3'], 1)[1],
    'Choose which open draft to release and send its call:\n' +
      `${retry('d2').text}\n${retry('d3').text}`,
  )
})

test('a rollback shows the live version and leaves reporting to the release', async () => {
  let reports = 0
  await throws(
    () =>
      memberRelease(
        'draft',
        () => Promise.resolve({ value: { deployed: true, version: 3 } }),
        () => Promise.resolve(2),
        () => {
          reports++
          return Promise.resolve()
        },
      ),
    'Version 2 is serving visitors.',
  )
  equal(reports, 0)
})
