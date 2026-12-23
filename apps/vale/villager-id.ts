// The same villager ids on every page and in the app's worker: the villager's
// own row, which everyone reads. A person's conversation with one is found
// rather than derived (conversations.ts).
import { uuidOf } from '@yaks/game'

export let eidOf = (id: string): string => uuidOf(`folk/${id}`)
