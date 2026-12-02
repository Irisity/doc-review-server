# HTML, entities and escapes

Entities: &amp; &lt;tag&gt; &copy; &#169; &#xA9; &nbsp;here and &notanentity;.

Escapes: \* \_ \# \[ \] \\ \` and a backslash before a letter: \a.

<div>
Raw HTML with <b>bold</b> and an &amp; entity.

Markdown *inside* the div.
</div>

<details>
<summary>A summary</summary>

Hidden detail text.
</details>

Inline <span>raw span</span> and <kbd>Ctrl</kbd>.

<!-- A note to the next reader. -->

<!--
A multi-line note
  with indentation.
-->

<!-- markdownlint-disable MD013 -->

Text with an inline <!-- comment --> inside.

> <!-- A comment
> inside a quote -->

<script>alert('stripped')</script>

<style>p { color: red; }</style>

<p data-src-start="0" data-src-end="9">A forged position.</p>
