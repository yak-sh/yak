---
doc:
  title: Showing Things in a Reply
guide:
  slug: show
  brief: the show block, which draws a task, decision or list inside an Operator's reply
  description: >-
    A fenced block in an Operator's Markdown reply that draws a stored thing or
    the rows of a query in place, live, as the person reading may see it.
---

# Showing Things in a Reply

An Operator's reply can draw a thing instead of describing it. Write a fenced
block whose language is `show`, between any two sentences. A reply can hold
several.

An id draws that row: its id, title and status, linked to its page.

````markdown
```show
T-12
```
````

A query draws a list of the rows it answers.

````markdown
```show
.task .order=-created.at .limit=5
```
````

Each part is read live from the space's Operator store as the person looking at
it, so it changes as the row does, and it draws nothing for someone who may not
read the row. The block holds only the id or the query, never the row's words.

Parts draw in the chat on a screen. By text, mail or on a call the block arrives
as it is written.

The rest of the guide is at <https://yaks.app/docs.md>.
