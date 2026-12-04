# Made-up test documents

These documents exercise the markdown cases that the source-mapping tests and
the rendered-text tests cover. Every one is invented for the tests, so the repository can hold them.
Documents from real repositories belong in the corpus at
`~/doc-review-corpus`, or in the folder that `DOC_REVIEW_CORPUS` names when it
is set. The corpus stays outside the repository.

`windows-line-endings.md` keeps its Windows line endings, and
`.gitattributes` stops git from converting them. One of its lines also holds a
lone carriage return on purpose, so keep it when you edit the file.
