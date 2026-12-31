## copy.json

`copy.json` sits at the app's root, beside `index.html`. It is a JSON object of
**snippets**, each a key and its text. A nested object reads as dotted keys, so
`cost.plans` is `{"cost": {"plans": "…"}}`, and a key written with its dots,
`{"cost.plans": "…"}`, reads the same. Group the keys by page and section:

```json
{
  "cost": {
    "title": "What it costs",
    "note": "A space is your address, like %{yours}, with its apps, their data and the people you invite.",
    "limits": "Tax is included. Going over a limit never deletes your apps or data. %{plans}.",
    "plans": "Compare plans and limits"
  }
}
```

Write it one snippet per line. When two people change different snippets, they
change different lines.

A snippet's value is plain text, never markup. A link, a bold word or any
element inside a sentence is a **slot**, `%{name}`, described below. `%%{name}`
is the literal text `%{name}`, and a lone `%` is a percent sign.
