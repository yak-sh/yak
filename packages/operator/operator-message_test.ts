import { equal, test } from '@yaks/testing'
import { client } from '@yaks/client'
import { TAB_PERSON } from '@yaks/platform/names'
import { loadVocab } from '@yaks/vocab'
import {
  type Message,
  messageFetch,
  messagesIn,
  operatorMessageWords,
} from './operator-message.ts'

let message = (request: string): Omit<Message, 'space'> => ({
  request,
  to: 'operator',
  say: `words ${request}`,
  files: [],
})
let settle = () => new Promise((done) => setTimeout(done, 5))

// A page graph whose chat page gives each request its `answers` in turn.
let rig = (answers: Record<string, (() => Response)[]>) => {
  let posted: string[] = [], taken: string[] = []
  let graph = client(loadVocab([operatorMessageWords]), [], {
    url: 'https://yaks.example/reach',
    connect: null,
    headers: { [TAB_PERSON]: 'P' },
    vault: false,
    wireVault: false,
    page: false,
    timer: () => {},
    report: () => {},
    fetch: messageFetch({
      post: (m, person) => {
        equal(person, 'P')
        posted.push(m.request)
        return Promise.resolve().then(answers[m.request].shift()!)
      },
      otherwise: () => Response.json([]),
      taken: (m) => void taken.push(m.request),
    }),
  })
  return { graph, posted, taken, mail: messagesIn(graph, 'ada') }
}
let yes = () => Response.json({ request: 'r', to: '/' })
let down = () => {
  throw new TypeError('Network request failed')
}

test('a message that reached nobody waits, then goes again under its own request', async () => {
  // A sign-in page answers 200 and takes nothing.
  let signIn = () => new Response('<h1>Sign in</h1>')
  let r = rig({
    a: [down, signIn, () => new Response('', { status: 503 }), yes],
  })
  await r.mail.send(message('a'))
  for (let tries of [1, 2, 3]) {
    await settle()
    equal([r.posted.length, r.mail.all().map((m) => m.say)], [tries, [
      'words a',
    ]])
    r.graph.wire!.wake()
  }
  await settle()
  equal([r.posted, r.taken, r.mail.all()], [['a', 'a', 'a', 'a'], ['a'], []])
  r.graph.close()
})

test('a refused message keeps its reason, the next still goes, and it can go again or be dropped', async () => {
  let no = () => Response.json({ message: 'Too big.' }, { status: 400 })
  let r = rig({ a: [no, yes], b: [yes], c: [no] })
  for (let id of ['a', 'b', 'c']) await r.mail.send(message(id))
  await settle()
  equal(r.mail.all().map((m) => [m.request, m.refused]), [
    ['a', 'Too big.'],
    ['c', 'Too big.'],
  ])
  equal(messagesIn(r.graph, 'bea').all(), [])
  await r.mail.again('a')
  await r.mail.drop('c')
  await settle()
  equal([r.taken, r.mail.all()], [['b', 'a'], []])
  r.graph.close()
})
