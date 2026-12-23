// The same villager ids on every page and in the app's worker: the villager's
// own row, which everyone reads, and each person's conversation with them,
// which only that person does.
import { uuidOf } from '@yaks/game'

export let eidOf = (id: string): string => uuidOf(`folk/${id}`)

/** The transcript of one person's conversation with one villager. */
export let talkOf = (id: string, person: string): string =>
  uuidOf(`talk/${id}/${person}`)
