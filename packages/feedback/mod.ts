/** The feedback tool shared by yak and yaks.app. @module */

/** The tool's name, hints, and arguments, shared by each host. */
export let feedback: {
  name: 'feedback'
  destructive: false
  openWorld: true
  input: {
    type: 'object'
    properties: Record<'text' | 'thread' | 'app' | 'space', {
      type: 'string'
      description: string
    }>
  }
} = {
  name: 'feedback',
  destructive: false,
  openWorld: true,
  input: {
    type: 'object',
    properties: {
      text: {
        type: 'string',
        description:
          'The feature request or bug report in the person’s words: what they wanted. yaks.app keeps what they pressed and what it showed them. With thread, what to add. Omit to read replies.',
      },
      thread: {
        type: 'string',
        description: 'The thread ID or private receipt from earlier feedback.',
      },
      app: {
        type: 'string',
        description: 'The slug or <space>/<app> of the app in use, if any.',
      },
      space: { type: 'string', description: 'The space in use, if any.' },
    },
  },
}

/** What both hosts say about the support conversation. */
export let description: string =
  'Send a feature request or bug report to the people who run yaks.app, in the person’s words, saying what they wanted. ' +
  'yaks.app records what a person pressed and what it showed them, and support starts from that record: send the report as they gave it, without asking them what they saw or did. ' +
  'Returns the support thread with what yaks.app recorded of what they did and saw. ' +
  'In a signed-in session, support replies arrive with your next tool result once they are ready. ' +
  'Pass thread to read the conversation and its fixes, or thread with text to add a follow-up.'
