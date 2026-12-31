## Replies and threading

A reply is an outgoing email that names the email it answers:

    await apply([
      { entity: { eid: '$them' }, email: { address: letter.mail.from } },
      { entity: { eid: '$reply' },
        doc: { title: `Re: ${letter.doc.title}`, body: 'Friday works.' },
        mail: { reply_to: letter.entity.eid },
        deliver: { to: '$them' } },
    ])

`mail.reply_to` names the incoming email's entity; the threading headers are
written from its `message_id`, so the reply appears in the same thread in the
recipient's mail client. `mail.target` is the other reference: it can name any
entity, so emails can be linked to the order, the booking or the recipe they are
about, and the page can draw the thread beside that entity.
