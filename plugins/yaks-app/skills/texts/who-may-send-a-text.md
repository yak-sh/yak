## Who may send a text

Writing `deliver` is allowed only to the app's owners and editors, the same rule
email follows. A visitor to an `open` app cannot send a text: their write
carrying `deliver` is refused whole (403, `Denied`), and nothing in it is saved.

`env.APP` in the app's `worker.js` writes as the app itself with the `editor`
role, so it may send. This is how an app texts its customers: the worker decides
who gets a text and what it says, after its own check has passed. A visitor
never chooses the recipient or the words. `env.STORE` writes as the person
viewing the page, so a visitor's request there cannot send.
