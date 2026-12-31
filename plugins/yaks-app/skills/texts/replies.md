## Replies

An answer to a text that arrived names that text as both its recipient and the
text it answers, and goes back the way it came: from the number it reached, to
the number it came from, through the same provider. It needs no consent row,
since the person wrote first:

    let { from, to, via } = arrived.text
    await apply([{ entity: { eid: '$reply' },
      text: { reply_to: arrived.entity.eid, from: to, to: from, via },
      doc: { body: 'Yes, Friday works.' },
      deliver: { to: arrived.entity.eid } }])

A reply whose `from`, `to` or `via` does not match the text it answers is
bounced.
