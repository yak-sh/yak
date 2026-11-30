import type { Prop, Scalar } from '@yaks/vocab'

// The type a value is coerced to before comparison — the vocabulary's property
// category flattened to the one name the lowerings switch on.
export type Tag = Scalar | 'enum' | 'eid'
export let tagOf = (c: Prop): Tag =>
  c.category == 'ref' ? 'eid' : c.category == 'enum' ? 'enum' : c.scalar!

/** An operand as a property of type `tag` holds it: a boolean is stored as 0
 * or 1, and `true` and `false` name those. Any other operand is as written. */
export let held = (value: string, tag: Tag): string =>
  tag != 'bool' ? value : value == 'true' ? '1' : value == 'false' ? '0' : value

/**
 * How `.distinct` and `.tally` count a property of type `tag`, alike here and
 * in @yaks/match: a number as the number it is, a boolean as the 0 or 1 it is
 * stored as (read back as `false` or `true`), a text, a time (its stored ISO
 * text), an enum member or an eid as its text, anything else not at all (null). A number cast to text would
 * not read as JavaScript writes it (a real 2 is `2.0`).
 */
export let tallied = (tag: Tag): 'number' | 'text' | 'binary' | null =>
  tag == 'binary'
    ? 'binary'
    : tag == 'number' || tag == 'priority' || tag == 'bool'
    ? 'number'
    : tag == 'text' || tag == 'time' || tag == 'enum' || tag == 'eid'
    ? 'text'
    : null
