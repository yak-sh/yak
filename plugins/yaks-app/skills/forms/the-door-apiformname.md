## The door: `./api/form/<name>`

Every app serves its forms at `./api/form/<name>`, where `<name>` is the form's
alias or its eid. The door answers anybody, signed in or not, whatever the app's
`access`: a private app can take sign-ups from the public through it, and
nothing else of the app is opened.

**`GET`** answers what a page needs to draw the form, and nothing about who
signed up:

    { "entity": { "eid": "…" },
      "doc": { "title": "Reserve the pavilion", "body": "…" },
      "form": { "thanks": "…" },
      "open": true,
      "questions": [
        { "entity": { "eid": "…" },
          "question": { "label": "Your name", "kind": "line",
                        "required": true, "order": 1 } } ] }

`open` is false before `opens`, from `closes` on, and once `capacity` is
reached. It never includes `notify`.

**`POST`** takes the answers, keyed by each question's eid, and answers `204`:

    await fetch('./api/form/pavilion', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answers: { [nameEid]: 'Ana Ruiz',
                                        [dayEid]: '2027-06-14' } }),
    })

A sign-up that cannot be taken answers `400` with a sentence to show the person:
`Answer every required question.` or `This form is closed or full.`

Beside `answers`, a page sends `signs`, which the door screens bots by (see "A
sign-up taken for a bot's"): `trap`, what was typed in a field people never see,
and `took`, the milliseconds from drawing the form to sending it. The kit's form
(@yaks/forms `fill`) sends both.

A page draws a form from what `GET` answers, so adding a question later is a row
and not a change to the page:

    let at = './api/form/pavilion'
    let form = await (await fetch(at)).json()
    let box = document.querySelector('#form')
    let type = { email: 'email', phone: 'tel', date: 'date' }
    box.innerHTML = form.questions
      .sort((a, b) => (a.question.order ?? 0) - (b.question.order ?? 0))
      .map(({ entity, question: q }) => `
        <label>${q.label}
          <input name="${entity.eid}" type="${type[q.kind] ?? 'text'}"
            ${q.required ? 'required' : ''}>
        </label>`).join('') + '<button>Send</button>'
    box.onsubmit = async (e) => {
      e.preventDefault()
      let answers = Object.fromEntries(new FormData(box))
      let sent = await fetch(at, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ answers }),
      })
      box.replaceChildren(sent.ok ? form.form.thanks ?? 'Thank you.'
                                  : await sent.text())
    }

Escape `q.label` if anybody but the app's own people can write questions.

**A plain HTML form works too**, with no script. Name each control by its
question's eid and post to the door:

    <form method="post" action="./api/form/pavilion">
      <label>Your name <input name="…the name question's eid…" required></label>
      <div style="position:absolute;left:-100vw" aria-hidden="true">
        <label>Leave this empty <input name="yak-trap" tabindex="-1"
          autocomplete="off"></label>
      </div>
      <button>Send</button>
    </form>

The `yak-trap` field is one people never see. A bot fills it in, and the door
holds what it sends.

The door answers a form post by sending the browser back to the page it came
from with `?yak-form=` in its address: a JSON object holding `at`, the door's
address, and either `sent: true` or `said`, the sentence that refused it.

**A draft's preview takes sign-ups too**, so a form can be tried from end to end
before `app_deploy`. They are checked as on the released app and kept on the
draft's branch: they send no letters and take no places on the live form.
