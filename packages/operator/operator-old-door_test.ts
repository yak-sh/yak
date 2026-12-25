// What the old builder door takes and refuses.
import type { Who } from '@yaks/platform/caller'
import { chatPath } from '@yaks/platform/routes'
import { equal, test } from '@yaks/testing'
import { oldDoor } from './operator-old-door.ts'
import type { Sending } from './operator-send.ts'

let ada: Who = { person: 'ada', role: 'owner' }

let post = async (who: Who, method = 'POST') => {
  let form = new FormData()
  form.set('say', ' a recipe box please ')
  let sent: Sending[] = []
  let out = await oldDoor(
    new Request('https://ada.yaks.app/api/build', {
      method,
      ...method == 'POST' ? { body: form } : {},
    }),
    {
      env: {},
      slug: 'ada',
      who,
      send: (s) => Promise.resolve(sent.push(s)),
    },
  )
  return { out, sent }
}

test('a line posted to the old door is said as a new app, and they are sent there', async () => {
  let { out, sent: [said] } = await post(ada)
  equal(out.status, 303)
  equal(
    new URL(out.headers.get('location')!).pathname,
    chatPath('ada', said.id),
  )
  equal([said.say, said.request], ['a recipe box please', {
    channel: 'chat',
    page: 'https://yaks.app/manage/ada/new',
    new_app: true,
  }])
})

test('the old door refuses a stranger and a viewer, and takes only a post', async () => {
  let refused = async (who: Who, method?: string) => {
    let { out, sent } = await post(who, method)
    return [out.status, sent.length]
  }
  equal([
    await refused({ person: null, role: null }),
    await refused({ person: 'bo', role: 'viewer' }),
    await refused(ada, 'GET'),
  ], [[401, 0], [403, 0], [405, 0]])
})
