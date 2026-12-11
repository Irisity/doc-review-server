// css-tree's tokenizer and utils entry points load none of the syntax data
// that its main entry reads from a JSON file at runtime, which the server's
// bundle cannot carry. @types/css-tree declares only the main entry, so these
// modules take their types from it.
declare module 'css-tree/tokenizer' {
  export { tokenize, tokenTypes } from 'css-tree';
}
declare module 'css-tree/utils' {
  export { ident } from 'css-tree';
}
