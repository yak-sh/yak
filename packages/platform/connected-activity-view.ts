import { createElement as h } from 'react'
import { Icon, More } from '@yaks/ui/parts'
import { Disclosure } from '@yaks/ux/conversation'
// @ts-types="@yaks/ui/lucide"
import search from 'lucide/dist/esm/icons/search.mjs'
// @ts-types="@yaks/ui/lucide"
import pencil from 'lucide/dist/esm/icons/pencil.mjs'
// @ts-types="@yaks/ui/lucide"
import globe from 'lucide/dist/esm/icons/globe.mjs'
// @ts-types="@yaks/ui/lucide"
import play from 'lucide/dist/esm/icons/play.mjs'
import type { Action } from './connected-activity.ts'

/** The Operator's conversation panel keeps this fold with its other work. */
export let ConnectedAgents = () =>
  h(Disclosure, {
    className: 'ConnectedAgents',
    summary: 'Connected agents',
    children: h(
      'div',
      { 'data-connected-agents': '' },
      h('p', { className: 'ConnectedAgents_Status' }, 'Loading activity…'),
    ),
  })

let part = (tag: string, name: string, field: string) =>
  h(tag, { className: name, [`data-connected-${field}`]: '' })

export let ConnectedConversation = () =>
  h(
    More,
    { className: 'ConnectedConversation' },
    h(
      More.Summary,
      { className: 'ConnectedConversation_Summary' },
      part('strong', 'ConnectedConversation_Name', 'name'),
      part('time', 'ConnectedConversation_Age', 'age'),
      part('span', 'ConnectedConversation_Latest', 'latest'),
    ),
    h('ol', {
      className: 'ConnectedConversation_Steps',
      'data-connected-steps': '',
      role: 'list',
    }),
  )

let icons = { read: search, write: pencil, browser: globe, run: play }

export let ConnectedAction = ({ action }: { action: Action }) =>
  h(Icon, { of: icons[action] })

export let ConnectedCall = () =>
  h(
    'li',
    { className: 'ConnectedCall' },
    h(
      More,
      null,
      h(
        More.Summary,
        { className: 'ConnectedCall_Summary' },
        part('time', 'ConnectedCall_Time', 'time'),
        part('span', 'ConnectedCall_Icon', 'icon'),
        part('span', 'ConnectedCall_Action', 'action'),
        h('a', {
          className: 'ConnectedCall_Target',
          'data-connected-target': '',
          target: '_blank',
          rel: 'noopener',
        }),
        part('span', 'ConnectedCall_Result', 'result'),
      ),
      h(
        More.Body,
        { className: 'ConnectedCall_Body' },
        part('code', 'ConnectedCall_Tool', 'tool'),
        part('span', 'ConnectedCall_Details', 'details'),
      ),
    ),
    part('div', 'ConnectedCall_Viewer', 'viewer'),
  )
