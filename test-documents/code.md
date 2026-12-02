# Code

Inline `code`, ``code with a ` backtick``, and `code that
crosses a line`.

```js
function greet(name) {
  return `Hello, ${name}!`;
}
```

~~~
A tilde fence.
  With indentation inside.
~~~

    An indented code block.
      With more indentation.

```a
a
```

- A list item with code:

  ```python
  def item():
      return 1
  ```

> A quote with code:
>
> ```
> quoted code
>   indented
> ```

```
A fence that holds HTML: <div>&amp;</div> and \* stays.
```

````md
```
A fence inside a longer fence.
```
````

```
An unclosed fence at the end of the document.
