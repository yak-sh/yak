## Typed questions and structured answers

Free text is for people to read. For a decision a page acts on, ask Jev
(`typesafe/jev`) a question with a typed answer by putting `questions` beside
the entry:

    await apply({
      entity: { eid: '$next' },
      entry: { session: smith },
      content: { body: 'Evening falls. The stranger has gone.' },
      using: { provider: 'workers-ai', model: 'typesafe/jev' },
      questions: {
        asked: {
          plan: {
            type: 'choice',
            instructions: 'Where does the smith go next?',
            criteria: { forge: 'back to work', well: 'to rest by the well' },
          },
        },
      },
    })

Each question's answer comes back as an entry of its own with an `answer`
component, named by the question:

    answer { question: 'plan', choice: 'forge', confidence: 0.82,
             probabilities: { forge: 0.82, well: 0.18 } }

A `choice` picks one of its criteria's names. A `noul` answers a yes-or-no as
the probability that it holds (`answer.noul`). A `score` places the answer along
ordered criteria (`answer.score`). The page reads the newest one with
`.entry.session=<smith>&.answer.question=plan&.order=-entry.seq&.limit=1`.

A model that does not answer typed questions refuses them rather than guessing;
only Jev answers them. The answers are for the page only: no later turn reads
them, or the questions another turn asked, so a transcript that a page asks
questions about every few minutes keeps its window for the conversation itself.
