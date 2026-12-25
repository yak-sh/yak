import { match, ok, test, throws } from '@yaks/testing'
import { submit, type Support } from './hosted.ts'

let support = (signedIn: boolean, held = 0, within = true) => {
  let opened: string[] = []
  let door: Support<{ eid: string; person: string | null }> = {
    signedIn,
    login: 'https://x.example/login',
    email: 'hello@x.example',
    read: () => Promise.resolve(null),
    opens: () => Promise.resolve(true),
    open: (words) => {
      opened.push(words)
      return Promise.resolve({
        thread: { eid: 't', person: null },
        where: 'ada/menu v1',
      })
    },
    add: (thread) => Promise.resolve(thread),
    recent: () => Promise.resolve(held),
    within: () => Promise.resolve(within),
    answer: (thread, lead) => ({ text: lead, value: { thread: thread.eid } }),
  }
  return { door, opened }
}

test('feedback opens a thread in the words it was said in', async () => {
  let { door, opened } = support(true, 2)
  let said = await submit(door, { text: ' The board scrolls. ' })
  match(said, { value: { thread: 't' } })
  ok(said.text.includes('with ada/menu v1'), said.text)
  match(opened, ['The board scrolls.'])
})

test('past the rate, feedback says it is kept and where else to write', async () => {
  let { door, opened } = support(true, 3)
  await throws(
    () => submit(door, { text: 'And again.' }),
    'That is 3 already this hour, and every one of them is kept and will be ' +
      'read. Save the rest for later, or write to hello@x.example',
  )
  await throws(
    () => submit(support(false, 0, false).door, { text: 'Again.' }),
    'Signing in at https://x.example/login raises it',
  )
  match(opened, [])
})
