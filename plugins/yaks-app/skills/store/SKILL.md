---
name: store
description: "Frontend Data (yaks.app). The @yaks/client frontend data API at ./api/client.js. Live reads with useAnswered and Answer, watch and subscribe, shared writes with apply, snapshots with readOnce, search, upload, digest, me, the outbox of unsaved writes, friends for the person's yaks.app friends and inviting one, morph for drawing rows in place, qr for SVG QR codes and store(base) for another app's store; the bundle of components a write sends; patching and deleting; compare-and-set with $was so two writers cannot both spend one value; read and write access; signing an app's own customers in with yaks.app's emailed or texted code, a passkey, Google or Apple, never a passcode the app stores; the created.by author stamp on a row; shared work queues for people and agents; seed.json seed data and store_load imports; and the HTTP endpoints underneath."
---

# Frontend Data

Every app has its own graph of data, the app's **store**. The platform serves
`@yaks/client` at `./api/client.js`, already connected to that store. See
[Query Syntax](../querying/SKILL.md) for filters.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Live data and collaboration](live-data-and-collaboration.md)
- [Shared work queues](shared-work-queues.md)
- [Importing the client with relative paths](importing-the-client-with-relative-paths.md)
- [Exports of client.js](exports-of-clientjs.md)
- [Client functions](client-functions.md): morph(el, html); qr(text, label);
  apply(bundles); watch(filter); readOnce(filter); search(text, filter?);
  subscribe(filter, cb); uploads(); upload(file, {name}?); digest(file); me();
  operatorSend(say, context?)
- [Client functions (part 2)](client-functions-part-2.md): outbox
- [Optimistic writes](optimistic-writes.md)
- [Bundle format](bundle-format.md): Patching, clearing and deleting;
  Compare-and-set with $was
- [Rows returned by a query](rows-returned-by-a-query.md)
- [Live queries with subscribe](live-queries-with-subscribe.md): Synchronized
  server time
- [Read and write access](read-and-write-access.md)
- [Signing in your app's customers](signing-in-your-apps-customers.md)
- [Author names on rows: created.by](author-names-on-rows-createdby.md):
  Identifying your rows
- [Seed data and imports](seed-data-and-imports.md)
- [Using an app from an agent](using-an-app-from-an-agent.md)
- [HTTP endpoints](http-endpoints.md)
- [Error responses](error-responses.md)
- [Common mistakes](common-mistakes.md)
