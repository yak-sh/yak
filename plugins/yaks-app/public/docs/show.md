---
doc:
  title: Showing Things in a Reply
guide:
  slug: show
  brief: the show block, which draws a task, decision, list or an app's rows inside an Operator's reply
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

A query after an app's name and a colon draws rows from that app's store.

````markdown
```show
recipes: .recipe .limit=5
```
````

An app's rows are read from that app's store when the part is drawn, with the
access the person looking has there. Someone without access to the app is told
so in place of the rows, and a query that answers none says there is nothing.

Every other part is read live from the space's Operator store as the person
looking at it, so it changes as the row does, and it draws nothing for someone
who may not read the row. The block holds only the id or the query, never the
row's words.

## A sign-in form

Somebody talking to an Operator before they have an account, as on yaks.app's
home page, signs up without leaving the conversation when the reply shows the
sign-in form. They give an email address or mobile number, then the code sent to
it, and keep the conversation and what it built.

````markdown
```show
{"$signin": {"SignIn": {}}}
```
````

Parts draw in the chat on a screen. By email, text message or in a chat room a
part arrives as words: its id, title and status, linked to its page in the
space, and a query as a list of them. It is read as the person the reply is for;
in a group text or a shared room it is the id or query alone. A form is its
name.

The rest of the guide is at <https://yaks.app/docs.md>.
