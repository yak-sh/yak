// mail_send as a directory still lists it: the subject is called `title`, and
// the answer is the letter alone. It calls this package's own mail_send in the
// app's store, as the caller.
//
// TODO: delete this file, ./listed-vocab.ts and ./listed.vocab.json at the
// next directory listing.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { text } from '@yaks/tools/arguments'

/** What a host lends this tool, as its `reach` option. */
export type Reach = {
  /** call a store's own tool as the caller */
  call: (name: string, args: Comp) => Promise<Bundle[]>
}

export let runs = (_host: unknown, { reach }: { reach: Reach }): Runs => ({
  mail_send: async (call) => {
    let { title, ...args } = argsOf(call)
    let made = await reach.call('mail_send', {
      ...args,
      to: text(args.to, 'to'),
      subject: text(title, 'title'),
      body: text(args.body, 'body'),
    })
    let letter = made.find((b) => b.mail)
    if (!letter) throw new Error('the letter was not written')
    return [letter]
  },
})
