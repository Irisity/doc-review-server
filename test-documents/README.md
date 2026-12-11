# Made-up test documents

The source-mapping tests and the text-parity test read every markdown and HTML document in this
folder, the pairs under `pairs/` included. The anchoring and diff corpus tests read only the pairs.
Every document is invented for the tests, so the repository can hold them.

Each folder under `pairs/` holds one pair: a `before` file and an `after` file with the same
extension, such as `before.md` and `after.md`, or `before.html` and `after.html`. The `readPairs`
function in `packages/core/test/documents.ts` skips a folder that lacks either file.

Documents from real repositories belong in the corpus at
`~/doc-review-corpus`, or in the folder that `DOC_REVIEW_CORPUS` names when it
is set. The corpus stays outside the repository.

`windows-line-endings.md` keeps its Windows line endings, and
`.gitattributes` stops git from converting them. One of its lines also holds a
lone carriage return on purpose, so keep it when you edit the file.
