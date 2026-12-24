import { description, feedback } from '@yaks/feedback'
import type { Command } from './run.ts'

/** What the feedback command and a local host's feedback tool both declare. */
export let declaration = {
  name: feedback.name,
  title: 'Send feedback about yak',
  description: description +
    ' Sign in with yak auth yaks.app to keep the thread under your account. ' +
    'If signed out, save the private receipt to read replies to the same thread.',
  destructive: feedback.destructive,
  openWorld: feedback.openWorld,
  positional: ['text'],
  inputSchema: { ...feedback.input, additionalProperties: false },
}

/** The CLI feedback command also works before a graph has been initialized.
 * Every command line lists it, so what sends one is loaded when it runs. */
export let feedbackCommand: Command = {
  ...declaration,
  run: async (args, ctx) =>
    (await import('./send_feedback.ts')).sendFeedback(args, ctx),
}
