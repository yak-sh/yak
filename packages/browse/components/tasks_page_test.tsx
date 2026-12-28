/** @jsxImportSource react */
// @yaks/task's Tasks page, offered by its `./views` facet, at its address.
import { test, tick } from '../testing.ts'
import { assert, assertEquals } from '@std/assert'
import { createElement as h } from 'react'
import * as tasks from '@yaks/task/views'
import { cache, config, owner } from '../live.ts'
import { host } from '../host_testing.ts'
import { bindHistory } from '../history.ts'
import { newAt } from '../navigation.ts'
import { mount } from './mount.ts'
import { Page } from './App.tsx'
import { AppSidebar } from './places.tsx'
import { contribute } from './inspect.tsx'
import '../domain-host.tsx'

test('the sidebar offers Tasks, and its page asks for the open tasks', async () => {
  let prior = config.host
  config.host = 'browser.test'
  let wire = host(() => ({ bundles: [] }))
  cache.value = {}
  owner.value = 'aaaaaaaa-0000-4000-8000-00000000000a'
  bindHistory(undefined)
  let drop = await contribute([tasks])
  let seen = mount(h('div', {}, h(AppSidebar, {}), h(Page, { at: '/tasks' })))
  try {
    await tick()
    assertEquals(
      seen.root.querySelector('.SideNav_Link[href="/tasks"]')?.textContent,
      'Tasks',
    )
    assert(seen.root.querySelector('.Shell_Tools > .Search input'))
    let make = seen.root.querySelector('.Shell_Tools > .Button-go:last-child')
    assertEquals(make?.textContent, 'New task')
    assertEquals(newAt(make!.getAttribute('href')!)?.from, '.kind=task')
    assertEquals(
      wire.asked().some((a) =>
        a.subscribe.includes('.task') && a.subscribe.includes('limit=100')
      ),
      true,
    )
  } finally {
    seen.free()
    drop()
    wire.free()
    owner.value = undefined
    config.host = prior
  }
})
