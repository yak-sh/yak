import { equal, test } from '@yaks/testing'
import { operatorResults } from './jump.ts'

test('a previous Operator response shows the same kinds, places and excerpts during rollout', () => {
  let space = { slug: 'press', title: 'Garden Press' }
  let task = { title: 'Invite artists', href: '/tasks/1' }
  let chat = {
    title: 'Guest list',
    href: '/chats/1',
    subtitle: 'Who shall we \x01invite\x02?',
  }
  let expected = [
    { ...task, group: 'Task', subtitle: space.title, fullText: true },
    { ...chat, group: 'Conversation', fullText: true },
  ]
  equal(
    operatorResults(space, [
      { ...task, group: 'Task · press' },
      { ...chat, group: 'Conversation · press' },
    ]),
    expected,
  )
  equal(operatorResults(space, expected), expected)
})
