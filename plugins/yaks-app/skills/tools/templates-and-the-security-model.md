## Templates and the security model

No code in a tool entry runs. Filling in the template produces exactly the
request body that a page's own `apply` or `query` would send, and that request
goes to the same `/api/` endpoints the page uses, **as the person calling the
command**. Three rules follow from that, and they are the whole security model:

- **The app's `access` decides.** A `public` app accepts a write from an owner
  or editor of the space; an `open` one from anyone who can reach it. A viewer
  running a write command gets the same message the page would have shown them:
  "you can read this app but not change it — an owner can make you an editor".
- **`created.by` names them**, so `.created` on the rows a command wrote reports
  who ran it.
- **A command grants no access beyond what the caller has on the page.**

Code that calls an outside API, uses a secret or computes an answer belongs in a
`worker.js`, not in a command.
