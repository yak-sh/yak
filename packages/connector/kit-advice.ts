import { caught } from '@yaks/workerd/defects'
import { handRolledIn } from '@yaks/platform/toolkit'
import { own } from '@yaks/platform/versions'

/** A line of an answer naming the kit parts that would draw the controls an
 * app's pages draw for themselves (toolkit.ts `handRolled`), or
 * nothing. A read that fails is filed and says nothing. */
export let kitSaid = (
  paths: string[],
  read: (path: string) => Promise<string>,
  toolkit: Parameters<typeof handRolledIn>[2],
  where: Record<string, string>,
): Promise<string> =>
  handRolledIn(own(paths), read, toolkit).then(
    (said) => said ? `\n${said}` : '',
    (error) => {
      caught(error, where)
      return ''
    },
  )
