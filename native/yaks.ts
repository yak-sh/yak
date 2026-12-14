// What the shell asks of yaks.app, through the doors a browser uses: the
// sign-in card's two posts, which leave the platform's session cookie in the
// phone's cookie store (every web view shares it), and the connector's tools at
// `/mcp`; an app's own store is @yaks/native/remote's.
import Constants from 'expo-constants'
import { type Variant, variantOf } from './variants.ts'

export let APEX = 'https://yaks.app'

/** The app this build is (app.config.ts puts it in `extra`). */
export let variant: Variant & { key: string } =
  Constants.expoConfig?.extra?.variant ?? variantOf()

/** One app of a space, as `app_list` answers it. */
export type App = { slug: string; title: string; url: string; access: string }

/** A space and its apps. */
export type Space = {
  slug: string
  title: string
  role: string
  apps: App[]
  /** the person's own machine answers them here (`app_list`) */
  machine?: boolean
}

/** Nobody is signed in on this phone, or the session ran out. */
export class SignedOut extends Error {}

/** yaks.app refused the call, saying why: sending it again as it is will
 * not change that. Any other failure reached nobody. */
export class Refused extends Error {}

let form = (fields: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
})

/** Ask for a sign-in code sent to an email address or a US mobile number. */
export let ask = async (address: string) => {
  let r = await fetch(`${APEX}/login`, form({ address }))
  if (!r.ok) throw new Error('That address could not be sent a code.')
}

/** Spend the code: the answer sets the session cookie. */
export let spend = async (address: string, code: string) => {
  await fetch(`${APEX}/login/code`, form({ address, code }))
  await spaces()
}

/** The pass a sign-in link opened in the shell carries (`/login/link?t=`):
 * a letter's, or a standing one somebody was handed; none where `url` is not
 * one. */
export let passIn = (url: string) => {
  let t = /\/login\/link\?(?:[^#]*&)?t=([^&#]+)/.exec(url)?.[1]
  return t ? decodeURIComponent(t) : null
}

/** Follow a sign-in link: its answer sets the session cookie, as a spent
 * code's does. */
export let follow = async (pass: string) => {
  await fetch(`${APEX}/login/link`, form({ t: pass }))
}

/** Call one of the connector's tools as the signed-in person; its answer's
 * value. */
export let tool = async <T>(name: string, args: object = {}): Promise<T> => {
  let r = await fetch(`${APEX}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  })
  if (r.status == 401) throw new SignedOut()
  if (!r.ok) throw new Error(`yaks.app answered ${r.status}`)
  let { result, error } = await r.json()
  if (error || result?.isError) {
    throw new Refused(error?.message ?? result?.content?.[0]?.text)
  }
  let said = result.structuredContent?.result as { output?: { value: T } }[]
  return said.find((b) => b.output)!.output!.value
}

/** Every space the person is in, with its apps, but those in the trash,
 * where nothing answers until the space is brought back. */
export let spaces = async () =>
  (await tool<{ spaces: (Space & { trashed?: object | null })[] }>(
    'app_list',
  )).spaces.filter((s) => !s.trashed)

/** A space's brand: its name, its Operator's, and its icon, as its Operator
 * page installs on a phone (its web manifest). */
export type Brand = { name: string; operator: string; icon: string | null }

/** The brand of the space at `slug`, or none where it answers none. */
export let brandOf = async (slug: string): Promise<Brand | null> => {
  let r = await fetch(`${APEX}/manage/${slug}/manifest.webmanifest`)
  if (!r.ok) return null
  let { name, short_name, icons } = await r.json()
  let src = icons?.[0]?.src
  return {
    name,
    operator: short_name,
    icon: src ? new URL(src, APEX).href : null,
  }
}

/** What a conversation on the person's own machine asks for: the provider
 * `machine`, which asks the machine for each whole turn, answered by the agent
 * standing there (on the box, Shep's native session; @yaks/harness
 * `operator`), and is refused where no machine of theirs answers. The model
 * is named because the conversation tools take a provider only with one; it
 * is the one the platform asks a machine for (workers/yak/config.ts
 * `agents.machine`). `machine-only` would not do: it runs the Operator's own
 * loop on the machine's models, never handing the turn over. */
let MACHINE = { provider: 'machine', model: 'gpt-6.2-sol' }

/** A conversation the person and their machine's agent hold in `space`,
 * begun with `prompt` under the id `request`, which a retry repeats. */
export let begin = (space: string, prompt: string, request: string) =>
  tool<{ session: string }>('conversation_start', {
    project: space,
    prompt,
    request,
    ...MACHINE,
  })

/** More words in that conversation, under the id `request`. */
export let carry = (
  space: string,
  session: string,
  text: string,
  request: string,
) =>
  tool<{ session: string }>('conversation_send', {
    project: space,
    session,
    text,
    request,
    ...MACHINE,
  })
