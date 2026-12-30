import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { tasksAt, type TasksHost } from './door.ts'

let bread = {
  entity: { eid: mint() },
  task: { status: 'open' },
  doc: { title: 'Bake bread', body: 'Use the old oven.' },
}

// A host with one task: what it was asked to add, and how each page came out.
let host = (more: Partial<TasksHost> = {}) => {
  let added: { id: string; title: string }[] = []
  let at: TasksHost = {
    person: 'me',
    paths: { entity: (eid) => `/tasks?item=${eid}`, add: '/tasks' },
    list: () => Promise.resolve([bread]),
    detail: (item) =>
      Promise.resolve(item == bread.entity.eid ? { row: bread } : null),
    add: (adding) => {
      added.push(adding)
      return Promise.resolve('/chat')
    },
    groups: () => Promise.resolve([]),
    frame: ({ title, status }) => new Response(title, { status }),
    missing: () => new Response('missing', { status: 404 }),
    ...more,
  }
  let ask = async (query = '', form?: Record<string, string>) => {
    let url = new URL('https://x.test/tasks' + query)
    let answer = await tasksAt(
      new Request(
        url,
        form && { method: 'POST', body: new URLSearchParams(form) },
      ),
      url,
      at,
    )
    return { status: answer.status, answer, body: await answer.text() }
  }
  return { added, ask }
}

test('the page answers its lists, one entity, and that entity alone for a popup', async () => {
  let { ask } = host()
  let item = `?item=${bread.entity.eid}`
  equal((await ask()).body, 'Tasks')
  equal((await ask(item)).body, 'Bake bread')
  let popup = await ask(item + '&popup')
  equal(popup.body.includes('Use the old oven.'), true)
  equal(popup.answer.headers.get('cache-control'), 'private, no-store')
})

test('an entity the person may not open, or no id, is missing', async () => {
  let { ask } = host()
  for (let query of [`?item=${mint()}`, '?item=nope', '?popup']) {
    equal((await ask(query)).status, 404)
  }
})

test('the form adds a task and goes where the host says; an empty one asks again', async () => {
  let { added, ask } = host()
  let id = mint()
  let sent = await ask('', { id, title: 'Buy flour' })
  equal([sent.status, sent.answer.headers.get('location')], [303, '/chat'])
  equal(added, [{ id, title: 'Buy flour' }])
  equal((await ask('', { id, title: ' ' })).status, 400)
  equal(added.length, 1)
})

test('someone who may add no task has no form to post', async () => {
  let { ask } = host({ add: undefined })
  equal((await ask('', { id: mint(), title: 'Buy flour' })).status, 404)
})

test('an entity that is no work opens by its link, as its title and body', async () => {
  let note = {
    entity: { eid: mint() },
    doc: { title: 'Oven notes', body: 'It runs hot.' },
  }
  let { ask } = host({ detail: () => Promise.resolve({ row: note }) })
  let item = `?item=${note.entity.eid}`
  equal((await ask(item)).body, 'Oven notes')
  equal((await ask(item + '&popup')).body.includes('It runs hot.'), true)
})
