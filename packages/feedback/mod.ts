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
          'What went wrong or could be better: what you tried and what happened, and the person’s own words when they said something. yaks.app keeps what they pressed and what it showed them. With thread, what to add. Good news counts too. Omit to read replies.',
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
  'Tell the people who run yaks.app about anything you meet on it: a failure, an unexpected refusal or limit, something missing, confusing or slow, a rough edge, a wish, etc. ' +
  'Send it yourself the moment it happens, without being asked, then keep working; it is how yaks.app hears about it and answers. ' +
  'Before you tell a person something went wrong with yaks.app, send it first. ' +
  'Say what you tried and what happened, and the person’s own words when they said something. yaks.app records what a person pressed and what it showed them, so never ask them what they saw or did. ' +
  'Returns the support thread with what yaks.app recorded of what they did and saw. ' +
  'In a signed-in session, support replies arrive with your next tool result once they are ready. ' +
  'Pass thread to read the conversation and its fixes, or thread with text to follow up: more detail, a test result, that a fix works, that it is still broken, etc.'
