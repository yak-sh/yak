// An agent changing an app through the connector: its work is kept as a task,
// what the task lacks is asked for on the answer, and a release never waits.
import { equal, test } from '@yaks/testing'
import { assertStringIncludes } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { storeQuery } from './build-door.ts'
import { bearerFor, connector, kernel, signIn } from './probe.ts'
import { CONVERSATION_META } from '@yaks/connector/connected-activity'

type Said = { isError?: boolean; content: { text?: string }[] }

let opened = async () => {
  let k = await kernel()
  let owner = await signIn(k)
  let browser = connector(k, owner.cookie)
  let { slug: space } = (await k.dir.own(owner.person))!
  await browser.tool('app_new', { space, slug: 'farm', title: 'Farm' })
  let bearer = await bearerFor(k, owner.cookie)
  let chat = (conversation?: string) => {
    let agent = connector(k, undefined, bearer)
    return async (name: string, args: Record<string, unknown>) => {
      let out = await agent.call('tools/call', {
        name,
        arguments: { space, ...args },
        ...conversation ? { _meta: { [CONVERSATION_META]: conversation } } : {},
      }) as Said
      await k.settled()
      return {
        failed: !!out.isError,
        text: out.content.map((c) => c.text ?? '').join('\n'),
      }
    }
  }
  return { k, browser, space, chat, person: owner.person }
}

let page = (words: string) => ({
  app: 'farm',
  op: 'write',
  path: 'index.html',
  content: `<!doctype html><title>Farm</title><p>${words}</p>`,
})

test('an agent is asked once for its task, seen by the next, and releases under it', async () => {
  let { chat, space } = await opened()
  let one = chat('one'), two = chat('two')
  let wrote = await one('app_files', page('Hi'))
  equal(wrote.failed, false)
  assertStringIncludes(wrote.text, `task_update with space: "${space}", task "`)
  let task =
    /task_update with space: "[^"]+", task "([^"]+)"/.exec(wrote.text)![1]
  let draft = /In draft ([\da-f-]+)/.exec(wrote.text)![1]

  let seen = await two('app_files', { app: 'farm', op: 'list' })
  assertStringIncludes(seen.text, 'Working on it now:')
  assertStringIncludes(seen.text, 'has not said what for')
  assertStringIncludes(
    (await two('app_list', { app: 'farm' })).text,
    'Working on it now:',
  )

  let named = await one('task_update', {
    task,
    title: 'Say hello',
    request: 'Can the farm say hello?',
  })
  equal(named.failed, false)
  let more = await one('app_files', { ...page('Hello'), draft })
  equal(more.text.includes('task_update with'), false)
  let out = await one('app_deploy', { app: 'farm', draft })
  assertStringIncludes(out.text, 'deployed')
  let after = await two('app_files', { app: 'farm', op: 'list' })
  assertStringIncludes(after.text, 'Worked on it before:')
  assertStringIncludes(after.text, 'Say hello')
})

test('a release goes ahead without its request, and asks for it on a task that exists', async () => {
  let { chat } = await opened()
  let one = chat('one')
  let wrote = await one('app_files', page('Hi'))
  let draft = /In draft ([\da-f-]+)/.exec(wrote.text)![1]
  let out = await one('app_deploy', { app: 'farm', draft })
  equal(out.failed, false, out.text)
  assertStringIncludes(out.text, 'deployed')
  let task =
    /task_update with space: "[^"]+", task "([^"]+)"/.exec(out.text)![1]
  let named = await one('task_update', {
    task,
    title: 'Say hello',
    request: 'Can the farm say hello?',
  })
  equal(named.failed, false, named.text)
})

test('a person at their own browser is never asked', async () => {
  let { browser, space } = await opened()
  let wrote = await browser.tool('app_files', { space, ...page('Hi') })
  equal(wrote.includes('task_update'), false)
  assertStringIncludes(
    await browser.tool('app_deploy', { space, app: 'farm' }),
    'deployed',
  )
})

test('an app an agent makes is its work from the start', async () => {
  let { chat } = await opened()
  let made = await chat('one')('app_new', { slug: 'barn', title: 'Barn' })
  equal(made.failed, false)
  assertStringIncludes(made.text, 'task_update with space: "')
  let seen = await chat('two')('app_list', { app: 'barn' })
  assertStringIncludes(seen.text, 'app_new')
})

test('a client with an older tool list has its words cited, its timing answered', async () => {
  let { chat } = await opened()
  let one = chat('one')
  let wrote = await one('app_files', page('Hi'))
  let task =
    /task_update with space: "[^"]+", task "([^"]+)"/.exec(wrote.text)![1]
  let named = await one('task_update', {
    task,
    title: 'Say hello',
    person_said: 'Can the farm say hello?',
    timing: true,
  })
  equal(named.failed, false)
  assertStringIncludes(named.text, 'timing ')
  let more = await one('app_files', page('Hello'))
  equal(more.text.includes('task_update with'), false)
})

test('every task of a batch cites its request, from a client that names no conversation', async () => {
  let { chat, k, person } = await opened()
  let agent = chat()
  let request = 'Can the farm have a map and a shop?'
  let made = await agent('task_new', {
    tasks: [{ title: 'Add a map' }, { title: 'Add a shop' }],
    request,
  })
  equal(made.failed, false, made.text)
  let cites = await storeQuery(
    k.env,
    (await k.dir.own(person))!,
    { person, role: 'owner' },
    '.cites&.edge&*',
  ) as Bundle[]
  let to = cites.map((b) => (b.edge as { to: string }).to)
  equal([to.length, new Set(to).size], [2, 1])
})
