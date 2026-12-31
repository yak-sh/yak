## What limits a visitor's questions

Every answer is a model call that spends the space's budget, and when the budget
is spent, `ask` is refused `429` until an owner raises it or the month turns. A
stranger who is not signed in is also limited to 300 requests per minute from
one address for the app's data, `ask` included; past that the answer is `429`
with `Retry-After: 60`.

`pace` does not limit asking. It limits how often one writer may change one
component on one row (<https://yaks.app/docs/components.md>, "Write permissions
and rate limits: `floor` and `pace`"), and a question to `./api/documents/ask`
writes no row. If the app saves each visitor's questions so an owner can read
them, give that component a `pace` to keep one visitor from rewriting a row in a
loop; it does not stop them adding new rows.
