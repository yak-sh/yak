## Uploading through MCP

In ChatGPT, select the file already attached to the conversation and ask
yaks.app to upload it to the destination app. `app_upload` takes `space`, `app`
and `file`. ChatGPT supplies the native `file` input and yaks.app reads its
temporary download URL. If the host omitted the filename, pass the original as
`name`. The chat's code environment does not need network access.

In Claude or another MCP client with access to the local file and outbound
HTTPS, compute the file's SHA-256 and byte count locally. Call `app_upload_link`
with `space`, `app`, `name`, `sha256`, `bytes` and optional `mime`. Send the
original bytes as a raw `PUT` body with the returned `Authorization` header. For
a shell, keep those returned values in variables.

```sh
curl --fail-with-body --request PUT --header "Authorization: $UPLOAD_AUTHORIZATION" \
  --upload-file "$FILE" "$UPLOAD_URL"
```

The upload authorization is private and expires after at most ten minutes. It
authorizes only the specified file into the selected app. You can retry the same
transfer until expiry. Both paths take up to 100 MiB per file and honor the
app's upload limits and the space's storage allowance. The file uses the app's
normal read permissions. Use a private app for private originals. A private
`url` opens for a signed-in reader, as in the `app_preview` browser, and answers
401 to a sandbox's `$YAKS_TOKEN`.

`app_upload` and the binary `PUT` both return
`{blob, attachment, sha256, name, mime, bytes, url}`. `blob` is the SHA-256 of
the original bytes. `attachment` identifies the row that records the filename
and MIME type. These are the same uploads a page's `upload()` makes, so they
keep embedded metadata and are available without a deploy.

To read an upload back through MCP, call `attachment_read` with `app` and either
id as `attachment`. It returns UTF-8 text, or the original bytes with
`encoding: "base64"`. `sandbox_write` with the same `app` and `attachment`, and
a `path`, copies the bytes into the sandbox. Both use your own access to the app
and read files up to 32 MiB.

### Publishing a file through MCP

For “a public link to this picture,” add `path` to `app_upload_link`, for
example `pictures/cover.png`. Send the file with the same `PUT` request above.
The `PUT` returns `{path, url, sha, mime, size}`. Give the person the returned
`url`, not the upload URL. Anyone can open the public URL without signing in.

Only the app's owners and editors can publish. If a file is already published at
that path, the tool or the `PUT` refuses and names the existing URL. Omit `path`
for an upload that uses the app's normal read permissions instead.

### Uploading a local file with `yak`

`yak app upload` reads a local file, computes its SHA-256 and byte count, and
prints the URL. Omit `--path` for a normal upload. To publish a picture at an
app-relative path, use:

```sh
yak app upload cover.png --app "$APP" --path pictures/cover.png
```

### Linking an upload to an existing document

Use `graph_schema` in the destination app to inspect the document's file
property. Use `graph_apply` in that same app to patch the existing document's
eid with the returned `blob` or `attachment`, according to what the property
references. Leave the other document fields out of the patch to preserve them.
For a property that references the blob eid, send this bundle in `entities`,
using the component and property names from the app's schema.

```js ignore
{ entity: { eid: documentId }, [component]: { [property]: upload.blob } }
```

If the app uses a `contains` edge for files, write an `edge{from, to}` with
`from` set to the document eid and `to` set to `attachment`, and include the
`contains{}` component. One document can have several such attachments.

### Inbound email fallback

If the connector cannot pass the attachment or the client's code environment
cannot send HTTPS, email the original file as an attachment to
`<space>.<app>@yaks.app`. Find the message with `mail_list` or `graph_query`
over `.mail` in the app's store. From the message eid, follow its `contains`
edges to the uploaded attachments. You can then use their attachment ids or
their `attachment.blob` values to update the document as above. See
[Receiving email](../mail/receiving-email.md#receiving-email).
