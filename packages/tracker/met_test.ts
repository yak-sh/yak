// What a person met, as support reads it: a failure that reached them is found
// by who they are and read back with the trail its page kept.
import { equal, test } from '@yaks/testing'
import { capture } from './report.ts'
import { fixture } from './fixture_test.ts'
import { metBy, metLines } from './met.ts'
import { line, sub } from '@yaks/query'

let crumb = (at: string, category: string, message: string) => ({
  at: `2026-10-02T00:00:0${at}.000Z`,
  category,
  message,
})

// A Connect press on yoder's Connections page that the broker refused, as
// the page and the door report it, and someone else's failure beside it.
let reported = async () => {
  let g = fixture()
  let met = (person: string, message: string, space?: string) =>
    capture(new Error(message), {
      sink: () => {},
      at: '2026-10-02T00:00:05.000Z',
      tags: {
        user_id: person,
        ...space ? { space } : {},
        page: '/manage/yoder/connections',
      },
      breadcrumbs: [
        crumb('1', 'navigation', '/manage/yoder/connections'),
        crumb('2', 'press', 'Connect in #gmail-mailbox'),
        crumb('3', 'fetch', '200 /manage/yoder/connections'),
        crumb('4', 'shown', 'The sign-in could not start.'),
      ],
    })
  await g.apply([
    ...met('matt', 'nango: no gmail-mailbox config', 'yoder'),
    ...met('ada', 'someone else'),
  ], { trusted: true })
  return await g.read(line`${sub(metBy('matt', '2026-10-01T00:00:00Z'))} *`)
}

test('a failure that reached a person is read back with what they pressed and saw', async () =>
  equal(metLines(await reported()), [
    '2026-10-02 00:00:05 yoder /manage/yoder/connections: Error: nango: no gmail-mailbox config',
    '  2026-10-02 00:00:01 navigation: /manage/yoder/connections',
    '  2026-10-02 00:00:02 press: Connect in #gmail-mailbox',
    '  2026-10-02 00:00:03 fetch: 200 /manage/yoder/connections',
    '  2026-10-02 00:00:04 shown: The sign-in could not start.',
  ]))

test('their own agent reads what they did and saw, not our side of it', async () =>
  equal(metLines(await reported(), true), [
    '2026-10-02 00:00:05 yoder /manage/yoder/connections: failed on yaks.app’s side',
    '  2026-10-02 00:00:01 navigation: /manage/yoder/connections',
    '  2026-10-02 00:00:02 press: Connect in #gmail-mailbox',
    '  2026-10-02 00:00:04 shown: The sign-in could not start.',
  ]))
