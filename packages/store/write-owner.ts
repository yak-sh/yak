import { json } from '@yaks/platform/refused'

// A queued write is scoped to the person who started the outbox. The host
// checks that scope against the credential on the same request as the write.
// Older hosts refuse an unfamiliar apply option before writing.
export let OWNED = 'owned'
export let OWNED_APPLY = 'apply?' + OWNED + '=1'
export let WRITE_OWNER = 'x-yak-write-owner'
export let OWNER_CHANGED = 'write_owner_changed'

export let ownerOf = (person: string | null): string => person ?? 'anonymous'

export let writeOwnerRefusal = (
  request: Request,
  person: string | null,
): Response | null =>
  new URL(request.url).searchParams.has(OWNED) &&
    request.headers.get(WRITE_OWNER) != ownerOf(person)
    ? json(
      409,
      OWNER_CHANGED,
      'Sign back in as the person who queued this edit to finish saving it.',
    )
    : null
