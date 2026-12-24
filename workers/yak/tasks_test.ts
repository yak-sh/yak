import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { mint } from '@yaks/graph'
import { talkPath, taskEntityPath } from '@yaks/platform/routes'
import { taskPart } from '@yaks/operator/task-rows'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { connector, kernel, seed, signIn, unique } from './probe.ts'

test('Tasks reads the Operator store and files one task and chat request per submission', async () => {
  let k = await kernel()
  let slug = unique('work')
  let owner = await seed(k, [{ slug, apps: ['recipes'] }])
  let viewer = await signIn(k)
  let outsider = await signIn(k)
  await k.dir.apply({
    entities: [{
      entity: { eid: mint() },
      member: {
        space: owner.eids[slug],
        person: viewer.person,
        role: 'viewer',
      },
    }],
  }, { 'x-yak-person': owner.person, 'x-yak-role': 'owner' })
  let agent = connector(k, owner.cookie)
  let run = (name: string, args: object = {}) =>
    agent.answer(name, { space: slug, ...args })
  let [{ rows: [task] }, { rows: [old] }] = await Promise.all([
    run('task_new', {
      title: 'Print recipes',
      body: 'Use one sheet.',
      domain: 'recipes',
    }),
    run('task_new', { title: 'Old work' }),
    run('task_new', { title: 'Bring the photos', assignee: owner.person }),
    run('goal_new', { title: 'Make recipes easy to share' }),
  ])
  await Promise.all([
    run('task_update', { task: task.entity.eid, status: 'wip' }),
    run('task_update', { task: old.entity.eid, status: 'done' }),
  ])
  let here = talkPath('tasks', slug)
  let get = (path = here, cookie = owner.cookie) =>
    k.at('yaks.app', path, { headers: { cookie } })
  let response = await get()
  assertEquals(response.status, 200)
  let doc = parseHTML(await response.text()).document
  assertEquals(doc.querySelector('.Frame_Bar h1')?.textContent, 'Tasks')
  assert(doc.querySelector('.Frame_Bar input[type=search]'))
  assert(!doc.querySelector('#content input[type=search]'))
  assertEquals(
    doc.querySelector('.Sidebar a[aria-current=page]')?.getAttribute('href'),
    here,
  )
  let sections = Array.from(doc.querySelectorAll('.Desk_Content h2')).map((h) =>
    h.textContent
  )
  assertEquals(sections, ['Needs you', 'Goals', 'recipes'])
  assertStringIncludes(
    doc.querySelector('.Desk_Content')!.textContent!,
    'In progress',
  )
  assert(!doc.querySelector('.Desk_Content')!.textContent!.includes('Old work'))

  let href = taskEntityPath(slug, task.entity.eid)
  assert(doc.querySelector(`a[data-entity-popup][href="${href}"]`))
  let popup = await get(href + '&popup')
  assertEquals(popup.status, 200)
  assertStringIncludes(await popup.text(), 'Use one sheet.')
  assertEquals((await get(href + '&popup', outsider.cookie)).status, 404)

  let ask = (cookie: string, id: string, title: string) =>
    k.at('yaks.app', here, {
      method: 'POST',
      redirect: 'manual',
      headers: { cookie, origin: 'https://yaks.app' },
      body: new URLSearchParams({ title, id }),
    })
  let id = mint()
  assertEquals((await ask(outsider.cookie, id, 'Hidden work')).status, 404)
  let title = 'Find a recipe for Sunday.'
  let body = title + ' ' +
    'It should feed the whole group. '.repeat(8).trimEnd()
  let first = await ask(viewer.cookie, id, body)
  let repeat = await ask(viewer.cookie, id, body)
  assertEquals([first.status, repeat.status], [303, 303])
  assertEquals(first.headers.get('location'), repeat.headers.get('location'))
  assertStringIncludes(first.headers.get('location')!, `${here}?item=`)
  let { rows } = await run('task_list', { query: '.task.status=open,wip' })
  let added = rows.filter((b) => taskPart(b, 'doc')?.title == title)
  assertEquals(added.map((b) => b.doc), [{ title, body }])
  let addedPopup = await get(
    taskEntityPath(slug, added[0].entity.eid) + '&popup',
    viewer.cookie,
  )
  assertStringIncludes(await addedPopup.text(), body)
  let sent = await ask(owner.cookie, mint(), 'Share the meal plan')
  assertEquals(sent.status, 303)
  assertStringIncludes(sent.headers.get('location')!, `/${slug}/operator/`)
})
