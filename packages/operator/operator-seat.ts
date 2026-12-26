// Who may ask a space's Operator's object: the words the kernel vouches in,
// and the admission of a request by the person's seat in the space.
import { QueryPage } from '@yaks/durable-object'
import { type Level, level, writes } from '@yaks/member'
import type { Withholds } from '@yaks/model'
import { vouched, type Who } from '@yaks/platform/caller'
import type { Space } from '@yaks/platform/directory-types'
import { HEARD, WAKE, WARM } from '@yaks/store/door'
import { answered } from '@yaks/store/meta'
import { rejected } from '@yaks/tools/arguments'

/** The header the kernel names the space with: the object's own name is that
 * eid, and this is how it learns it. */
export let SPACE = 'x-space-eid'
/** The header the kernel says the space it read in, beside its vouch for the
 * asker's seat there: the object takes the kernel's word for both. */
export let SEAT = 'x-yak-seat'
export let CONTENT_APP = 'x-yak-content-app'
/** The header the kernel says what the asking agent withholds in. */
export let WITHHOLDS = 'x-yak-withholds'
export let READY = '/operator/ready'
/** A seat in the space moved. */
export let SEATED = '/seated'
/** Nobody is refused at the handshake rather than mid-conversation. */
export let NOBODY = 'sign in to build here'
export let NOT_A_WRITER = 'only a member who writes can build here'

let no = (status: number, message: string) =>
  Response.json({ error: 'Refused', message }, { status })

/** A space's object as its host reaches it: `make` is called again for each
 * try. */
export type OperatorDoor = (make: () => Request) => Promise<Response>

/** The kernel asking a space's object at `path`, with `said` as any further
 * headers. Its caller reads the answer, a refused one included. */
export type KernelAsk = (
  path: string,
  body: unknown,
  said?: Record<string, string>,
) => Promise<Response>

/** The kernel's word to `space`'s object, through `door`. */
export let kernelAsk =
  (door: OperatorDoor, space: string): KernelAsk => (path, body, said = {}) => {
    let sent = JSON.stringify(body)
    return door(() =>
      new Request('https://builder' + path, {
        method: 'POST',
        headers: {
          ...said,
          'content-type': 'application/json',
          'x-yak-kernel': '1',
          [SPACE]: space,
        },
        body: sent,
      })
    )
  }

/** What the object answered, or its refusal thrown: the caller's own as it was
 * said, anything else as the object failing. */
export let answerOf = async (response: Response): Promise<unknown> => {
  if (response.ok) return await response.json()
  let error = await answered(response)
  throw response.status < 500 ? rejected(response.status, error.message) : error
}

let KERNELS = [
  WAKE,
  WARM,
  HEARD,
  READY,
  SEATED,
  '/revive',
  '/wipe',
  '/restore',
  '/restart',
]

/** The refusal of a request on one of the kernel's own paths (or `also`)
 * without its word, else null. */
export let kernelOnly = (
  request: Request,
  also: string[] = [],
): Response | null => {
  let { pathname } = new URL(request.url)
  return request.headers.get('x-yak-kernel') == '1' ||
      ![...KERNELS, ...also].includes(pathname)
    ? null
    : no(403, NOBODY)
}

/** The headers saying `space` and `who`'s seat in it. */
export let seated = (space: Space, who: Who): Record<string, string> => ({
  [SPACE]: space.eid,
  // A header holds Latin-1 alone, and a title or a name may not.
  [SEAT]: encodeURIComponent(JSON.stringify(space)),
  ...who.contentApp ? { [CONTENT_APP]: who.contentApp } : {},
  ...who.withholds
    ? { [WITHHOLDS]: encodeURIComponent(JSON.stringify(who.withholds)) }
    : {},
  ...vouched(who),
})

/** The space and seat the kernel said (`seated`), or null where it said
 * none: a caller that read no seat, whose word is only who is asking. */
export let seatOf = (
  headers: Headers,
): { space: Space; role: Level | null; administrative: boolean } | null => {
  let space = headers.get(SEAT)
  let role = headers.get('x-yak-role')
  return space == null ? null : {
    space: JSON.parse(decodeURIComponent(space)) as Space,
    role: role ? level(role) : null,
    administrative: headers.get('x-yak-administrative') == '1',
  }
}

/** The agent the kernel says asks for `person`: none where the person asks with their own hand. */
export let askedBy = (
  headers: Headers,
  person: string,
): { actor?: string; withholds?: Withholds } => {
  let actor = headers.get('x-yak-actor')
  let withholds = headers.get(WITHHOLDS)
  return {
    ...actor && actor != person ? { actor } : {},
    ...withholds
      ? { withholds: JSON.parse(decodeURIComponent(withholds)) }
      : {},
  }
}

export type Access = {
  space?: Space | null
  role?: Level | null
  administrative?: boolean
}

export type Admitted<T> =
  | { refused: Response }
  | {
    refused?: undefined
    person: string
    spaceId: string
    space: Space
    role: Level | null
    administrative?: boolean
    contentApp?: string
    opened: T
  }

/** A person's request, let in by their seat or refused. The store opens while
 * a seat nobody said is read, and the seat is read on every such request, so
 * one removed stops being answered at once. */
export let admitted = async <T>(
  request: Request,
  { open, seat, viewing, panel }: {
    open: () => Promise<T>
    seat: (
      space: string,
      person: string,
      administrative: boolean,
    ) => Access | Promise<Access>
    viewing: (request: Request) => boolean | Promise<boolean>
    /** Whether a content app's panel may ask at this path. */
    panel: boolean
  },
): Promise<Admitted<T>> => {
  let person = request.headers.get('x-yak-person')
  let spaceId = request.headers.get(SPACE)
  if (!person || !spaceId) return { refused: no(401, NOBODY) }
  let opening = open()
  opening.catch(() => {})
  let access = seatOf(request.headers) ?? await seat(
    spaceId,
    person,
    request.headers.get('x-yak-administrative') == '1',
  )
  let { space, administrative } = access
  if (!space) return { refused: no(404, 'that space is gone') }
  let role = administrative ? 'owner' as const : access.role ?? null
  let contentApp = request.headers.get(CONTENT_APP) ?? undefined
  if (
    contentApp
      ? !panel
      : !writes(role) && !(role == 'viewer' && await viewing(request))
  ) return { refused: no(403, NOT_A_WRITER) }
  return {
    person,
    spaceId,
    space,
    role,
    administrative,
    contentApp,
    opened: await opening,
  }
}

/** The answer to a read too large to hold at once; anything else is thrown. */
export let tooLarge = (error: unknown): Response => {
  if (!(error instanceof QueryPage)) throw error
  return no(
    400,
    'This conversation view is too large to read at once. Reopen it from its newest messages without loading earlier history.',
  )
}
