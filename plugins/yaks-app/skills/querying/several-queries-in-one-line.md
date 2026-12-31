## Several queries in one line

Separate queries with `;` to read them in one request. The answer is an array
with one answer for each query, in order. A shared `$name` joins them: alone it
stands for the row, and as a value for that property.

    .recipe&.count; .chore&.count
    → [{count: 3}, {count: 7}]

    $r&.recipe&?doc; .comment.target=$r&?doc
    → [the recipes with comments, the comments on them]

A name used in only one query constrains nothing. Each query keeps its own
`.fields`, `.order`, `.limit` or `.count`, applied after the join. Quote a value
that ends in a `;`. A live query takes one query.
