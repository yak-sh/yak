## Quoting values

Quotes keep a value together across both separators, whitespace and `&`:

    await readOnce('.doc.title~="Lemon drizzle"')
    await readOnce('.web.url="https://x.test/p?a=1&b=2"&?web')

Unquoted, the `&` in that URL would end the predicate and start a second one.
Quoting is how you avoid that; percent-encoding a value with an `&` in it does
not survive the trip, because the HTTP endpoint decodes each part of the query
string before the grammar reads it. Quote it.

A value with a space but no `&` works unquoted (`.doc.title~=Lemon drizzle` is
one predicate), but only until another predicate is added to the filter. Quoting
always works, so quote such values.
