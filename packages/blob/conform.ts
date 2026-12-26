/// <reference types="@cloudflare/workers-types/index.d.ts" />
// The Cloudflare gate (not published — see deno.json). `objectBlobs` takes a
// bucket typed structurally, so the shipped source imports nothing and
// `deno check` reads it with no Cloudflare package installed. This file is
// where that hand-written type is checked against the runtime's own: it is
// compiled with `@cloudflare/workers-types` in scope, so the bucket here is the
// R2 binding wrangler declares.
//
// Nothing runs. The lines below are assignments the type-checker either accepts
// or rejects, which is the whole assertion.
//
// `deno task check:types` checks it in the Workers program, apart from Deno's, because those runtime types are global: with them in scope
// `Response.json()` returns `unknown`, and every other file in the repo would
// be checked against a Worker it does not run in.

import { bucketObjects, objectBlobs, type Objects } from './object.ts'
import type { Multipart } from './parts.ts'
import type { Blobs } from './store.ts'
import type { Versions } from './version.ts'

/** An R2 bucket is a byte store, with no adapter in between. */
export let r2Blobs = (bucket: R2Bucket): Blobs => objectBlobs(bucket)

/** And a store keyed by name, the same way. */
export let r2Objects = (bucket: R2Bucket): Objects => bucketObjects(bucket)

/** And its multipart upload is what `parts` assembles with. */
export let r2Multipart = (bucket: R2Bucket): Multipart => bucket

/** And its listings name the exact versions `versions` reads. */
export let r2Versions = (bucket: R2Bucket): Versions => bucket
