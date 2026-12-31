## The manifest: open, asking, editors upload

    { "models": "open",
      "blob": { "floor": "editor" } }

Make the app with `app_new(access: "open")`. Each line of the manifest does one
thing:

- **`access: "open"`** lets anyone with the link write the app. Asking a model
  is a write to the space's budget, so a `public` app answers its members only.
- **`"models": "open"`** lets anyone who may write the app ask its models, which
  on an `open` app is anyone with the link. Every answer spends the space's
  budget (<https://yaks.app/docs/models.md>, "Who may call a model").
- **`"blob": {"floor": "editor"}`** keeps uploads to owners and editors. Without
  it, an `open` app takes a visitor's upload, and a visitor's PDF would become
  part of the library and be cited in answers. A visitor's upload is refused
  before any bytes are kept:

      someone signed out may not write attachment in <app> — editor is the least that may: a grant of editor on the app, which an owner of the app or of its space gives

Add the people who keep the library as editors with `member_add`. Owners can
already manage the library.
