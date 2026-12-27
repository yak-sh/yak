# Hosted model executor

The executor runs hosted model calls in a Cloudflare Workflow outside the kernel
Worker. An **executor release** is one Worker and Workflow name, such as
`yak-model-v1`. Accepted calls keep that executor release while kernel deploys
replace the app Store that requested them. Private requests and receipts live in
the `RECEIPTS` R2 bucket.

## Build and deployment

From the repository root, bundle without deploying:

```sh
deno run -A workers/model/wrangler.ts deploy --dry-run
```

The wrapper is @yaks/cloudflare/release, which runs the Wrangler that package
pins, and reuses the pnpm installation and workspace import paths.
`sh bin/build-model` (or `deno run -A workers/model/wrangler.ts deploy`)
publishes the release this config names.

The build records the commit and a hash of the bundle, bindings and Wrangler
pin. It skips an unchanged executor release and refuses to replace a published
executor release with changed inputs. A release whose Workflow does not exist
yet has accepted no call, so deploying finishes it; a deploy cut off after its
upload is tried again. Give changed code another Worker and Workflow name and
retain prior executor releases for their accepted calls.

A production kernel build publishes the release main names when it serves
nothing yet, then binds it (@yaks/cloudflare siblings.ts `executor`), so
renaming the release in `wrangler.toml` ships it with the next kernel deploy. A
change under `workers/model` alone is outside the kernel's watch paths and waits
for the next one. Retiring a drained release is kernel integration work.

## Account setup

Create the private R2 bucket `yak-model-receipts` before activation. Bucket
creation is an account operation:

```sh
npx --yes --prefer-offline wrangler@4.111.0 r2 bucket create yak-model-receipts
```

The `KERNEL` service binding calls the kernel's `ModelHost`, its authenticated
receipt host. The build refuses to publish a release without this binding;
publishing it first would freeze the binding out of its immutable configuration.
There is no public route or workers.dev endpoint. Provider credentials are
forwarded at the executor's outbound boundary; private request objects contain
no credential values.

## Kernel integration

A production kernel build inspects this executor release's deployments before
uploading. It publishes a release that serves nothing yet, then adds the `MODEL`
service binding only when one version serves all traffic. When publishing or
deployment inspection fails, hosted calls keep running inline; staging and local
probes always do. The kernel's `MODEL_RECEIPTS` binding reads the same private
bucket as the executor's `RECEIPTS` binding.

The kernel freezes the request privately before pinning `inference` on the ask.
For ask `a`, the `Inference` Workflow parameters are:

```json
{
  "call": "a",
  "executor": "yak-model-v1",
  "request": "inference/apps/<app eid>/yak-model-v1/a/request",
  "receipt": "inference/apps/<app eid>/yak-model-v1/a/receipt"
}
```

The request object is `FrozenInference` from `@yaks/model`: the same `call` and
`executor`, the provider (the `name` it serves under, a sentinel `key` and the
options `with` it is given for this call, as the kernel's config gives them with
a sentinel standing in for each of the platform's credentials), and a
`frozenRequest` from `@yaks/model`. The executor (@yaks/model/executor) names no
provider itself: `config.ts` lists the provider plugins it composes, each a
`./provider` facet (@yaks/model `ProviderFacet`), and the first serving the
call's `name` makes its model, lent the call's grants as `fetch`, its media
receipts and the executor's artifact store. The kernel never replaces that
object on retry. An image or document the store can read again is frozen as its
`source` and `size`, never its bytes (`frozenRequest` with `sources`): the
executor reads each through the kernel's `read` as the call runs, so an order's
photos are never kept here and expire or are erased on their own terms. A call
is admitted by its frozen request's size plus its sources' bytes.
`ModelExecutor.submit` creates or finds the Workflow whose instance id is the
ask eid. `version` returns its executor release and Worker version metadata. The
service has no public fetch door.

`InferenceKernel` in `@yaks/model` defines the `ModelHost` service contract.
`submitted` reads the ask's submission mark; `claim` atomically writes it only
if absent; `checkpoint` awaits provider-owned acknowledgement marks. `claim`
returns `{claimed: boolean}` or `{refused: {code, reason}}`; the executor
translates a refusal into its local `ModelError`, keeping expected budget
refusals separate from transport failures across RPC. `grants` authorizes
credentials for that ask at each outbound call. `read` answers the bytes of a
source the ask's frozen request names, from its app's own files. The executor
swaps the grants in-process with `@yaks/egress`, so the provider stream stays
outside the kernel.

The bucket keeps the complete `InferenceReceipt` at the receipt reference,
provider evidence beside it at `media`, and generated artifacts under
`artifacts/<address>` in the same folder. Everything a call keeps is under
`inference/apps/<app eid>/<executor>/<ask>/` (@yaks/model/inference-keys), so
erasing the app deletes it. A call that finishes after its app was erased is
deleted as it is delivered. Releases before `yak-model-v8` kept a call at
`inference/<executor>/<ask>/` and its artifacts at the bucket's `artifacts/`.
`delivered` idempotently publishes the receipt reference on the original ask and
owes its graph delivery and settlement. `report` durably reports a failure once
for that ask; its reason and exception retain the evidence needed by the
tracker. A failed delivery leaves the complete answer intact. After bounded
Workflow retries, an unrecoverable generation publishes an interruption without
clearing its submission mark.
