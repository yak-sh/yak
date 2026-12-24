// Which stored text a store embeds, independent of model bindings.
import { type Field, fields, resolved, searched } from '@yaks/embedding'
import type { Derived } from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'

/** The text a store embeds: every property its vocabulary marks searched,
 * read through its derived columns, so a body kept by address is its prose. */
export let texts = (vocab: Vocab, derived: Derived): Field[] =>
  resolved(fields(vocab, searched), derived)
