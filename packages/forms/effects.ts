// What happens after a form or a sign-up commits: the `@yaks/forms/effects`
// entry point, the code behind `form_held` and `form_post` (./vocab.json).

import type { Handlers } from '@yaks/effects'
import type { Options } from './options.ts'
import { formPost } from './mail.ts'

export { formPost, lettered, PURPOSES, told } from './mail.ts'

/** `form_held`, telling the host a form is here, and `form_post`, writing
 * a completed sign-up's letters as `options` say. */
export let effects = (_host: unknown, options: Options = {}): Handlers => ({
  form_held: async () => {
    await options.held?.()
  },
  form_post: formPost(options),
})
