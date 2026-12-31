## Template variables

`$arg` anywhere in the template — a key's value, a query string, an element of a
list — is a **variable**, the same `$var` syntax that writes to the store and
the query grammar use. An argument of that name binds it, and the variable is
replaced by that argument's value.

**A string that is nothing but a bound variable keeps the argument's own type.**
So `"miles": "$miles"` writes the number `5`, not the string `"5"`, and
`"ready": "$ready"` writes a boolean. This is the form to use for every property
that is not text.

**A variable inside a longer string is spliced in as text**, so a `title` of
"Run by $who" writes `Run by Ada`. In a `query`, a spliced value is
percent-encoded — a filter is written as a query string, and a title with an `&`
in it would otherwise read as the start of the next filter. `$$` is a literal
dollar sign.

**A variable that no argument binds is an alias**, as `$run` is in any write to
the store: the store creates a new entity in its place, and every other `$run`
in the same call refers to that entity. Whether a variable is an argument or an
alias depends on whether an argument of that name was sent.

A variable that names neither an argument nor an entity the template writes is a
typo, and a deploy refuses it:

    log_run: $when names no input and no entity here — declare it in
    log_run.input
