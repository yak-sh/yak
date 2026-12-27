/** The Operator's typed navigation tool. */
import type { Tool } from '@yaks/session'
import { CallError } from '@yaks/tools/errors'
import { destination, manageTabs } from './operator-go.ts'

export let goTo: Tool = {
  name: 'go_to',
  title: 'Open a view',
  step: { doing: 'Opening a view…', done: 'Offered a view', icon: 'look' },
  description:
    'Open the next thing the person wants to see in this space. Use kind app to open an app beside the current chat, chat to open its dedicated chat, manage to switch tabs (profile, friends and invite are pages of the person’s own account, the same in every space; profile is where they see every email address and number that signs them in, remove an old or lost one, and sign out browsers; invite shows their invite link and code), or entity to open a task or decision in a popup. Use it at most once per turn, when the person asks to go there or after you make the thing they will want to see next. A new app already opens automatically when no app is selected. The page waits for their choice if they are typing or looking elsewhere, so do not say it moved.',
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['app', 'chat', 'manage', 'entity'] },
      app: { type: 'string', description: 'App slug in this space.' },
      tab: { type: 'string', enum: [...manageTabs] },
      entity: {
        type: 'string',
        description: 'Task or decision UUID from the tool that returned it.',
      },
    },
    required: ['kind'],
  },
  run: (args) => {
    if (!destination(args)) {
      throw new CallError('arguments', 'Give a destination for the view.')
    }
    return 'Offered the view in their conversation.'
  },
}
