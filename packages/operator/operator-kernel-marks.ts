// What the kernel says beside a request to a space's Operator, and what a
// request may do for carrying it. It imports only the seat's header names, so the kernel's door to
// the object loads it without the Operator.
import { SPACE } from './operator-seat.ts'

/** The header on a write the kernel made itself, having kept the bytes it
 * names. `carried` takes it off a browser's. */
export let KEPT = 'x-yak-kept'

/** The kernel asks for the shared Tasks view on behalf of a space seat. */
export let TASKS = 'x-yak-tasks'

/** The header on a read the kernel makes for the platform's admin inspecting
 * the whole store, having recorded it (@yaks/admin/admin-door `inspecting`). `carried` takes
 * it off a browser's. */
export let INSPECT = 'x-yak-inspect'

/** Whether a socket's attachment is one its Operator store's @yaks/api door
 * holds (operator-api.ts): the read it was opened with, as
 * @yaks/durable-object's `sockets` keeps it, rather than a `Held`. */
export let paged = (attached: unknown): boolean =>
  !!attached && typeof attached == 'object' && 'read' in attached

/** A request carried on to the object, with none of the words the kernel
 * vouches in left from its caller: the kernel says those itself. */
export let carried = (to: string, req: Request): Request => {
  let out = new Request(to, req)
  for (let [h] of [...out.headers]) {
    if (h == SPACE || h.startsWith('x-yak-')) out.headers.delete(h)
  }
  return out
}

/** What a request may do at the kernel's word: `acts` where the kernel marked
 * it (`KEPT`), `admins` with them for the platform's admin, and the whole store
 * where an admin's read of it was recorded (`INSPECT`). */
export let marked = <K extends object, A extends object>(
  headers: Headers,
  administrative: boolean,
  acts: K,
  admins: A,
): { kept?: true; whole?: true } & Partial<K & A> =>
  ({
    ...administrative && headers.get(INSPECT) == '1' ? { whole: true } : {},
    ...headers.get(KEPT) == '1'
      ? { kept: true, ...acts, ...administrative ? admins : {} }
      : {},
  }) as { kept?: true; whole?: true } & Partial<K & A>

/** Whether a page's read takes in everyone's conversations, which it does only
 * where the kernel asked, having audited it. */
export let everyoneAsked = (
  everyone: boolean | undefined,
  headers: Headers,
): boolean => !!everyone && headers.get(KEPT) == '1'
