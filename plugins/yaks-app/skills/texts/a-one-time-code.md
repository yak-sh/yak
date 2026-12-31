## A one-time code

To confirm a customer's number, the worker makes a short random code, keeps only
its hash with an expiry on a row of its own that visitors cannot read (a
component declared with `"readers": "editor"`,
[Components](../components/SKILL.md)), and texts the code. When the customer
types it back, the worker compares hashes and checks the expiry. Never keep the
code itself, a password or a passcode in the store.
