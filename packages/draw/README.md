# @yaks/draw

An agent's own pictures through one door. `image_draw` (`yak image draw`) is the
way an agent on the box calls a paid image model for its own work: a sample
book, a style trial, a redraw it is checking. It is a box plugin only;
yaks.app's stores draw through their builders.

Jeff, verbatim: "Use tiny images if you want the whole book. Use few images if
you want to proof the quality". So a drawing is:

- **small** by default: low quality, at most 1024 pixels on its longer side
  (`tiny`), whatever `size` the picture is meant for, grown to the model's
  minimum of 655,360 pixels when it falls below it (keeping its shape);
- **full quality** only with `proof`, at most three a session on the default
  budget;
- **free** with `mock`: a grey placeholder at the size, from @yaks/mock, to
  check a flow end to end;
- **held to its session's budget**: $5 unless the call names `budget`, as a
  customer's whole book does. A session past its budget is refused before it
  pays.

Each drawing is kept as a row,
`drawing{prompt, model, quality, size, file,
mock}` beside
`cost{dollars, reported}` (@yaks/model), written by the session that drew it
(`created.via`). Each answer says what the drawing cost and what the session has
spent; `.drawing .cost` in the graph is every agent's drawing spend.

It draws with GPT Image 2.6 Sunburst on the box's own key, `OPENAI_DRAW_KEY` in
the box's vault: a service account of OpenAI's "yak image pilot" project, which
allows image models only, so its spend shows as one key in
`yak admin
openai-spend`. No agent mints a key or reads OpenAI's Admin key to
draw.

```sh
yak image draw --prompt 'a lighthouse keeper at dawn' \
  --out /home/yaks/.printbound/42/tiny/10.png --size 2400x3040
yak image draw --prompt '…' --out /home/yaks/.printbound/42/10.png \
  --size 2400x3040 --proof --references /home/yaks/.printbound/42/swatch.png
yak image draw --prompt '…' --out "$PWD/.scratch/10.png" --mock
```

`bin/printbound-make.ts` draws a book's pages on the same key, with `tiny` and
`PROOF` from here and a budget of its own per run.
