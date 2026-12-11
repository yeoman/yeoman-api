# @yeoman/ejs-editor

[![NPM version][npm-image]][npm-url]
[![NPM Test](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml/badge.svg)](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml)

> An EJS render editor over a mem-fs-editor, with compiled templates

`render()` and `renderAsync()` of a render editor rendered with [EJS](https://ejs.co), built on [`@yeoman/format-editor`](../format-editor). The EJS version is this package's, not the editor's: a mem-fs-editor without templates, or of any version, works.

```js
import { createEjsEditor } from '@yeoman/ejs-editor';

const ejsEditor = createEjsEditor(editor, { compiledTemplates: true });
ejsEditor.render('templates/**', 'app', { name: 'app' });
await ejsEditor.renderAsync('templates/**', 'app', { name: 'app' });
```

`createEjsFormat(options)` is the format alone, for a format editor, which renders it itself:

```js
import { createFormatEditor } from '@yeoman/format-editor';
import { createEjsFormat } from '@yeoman/ejs-editor';

const files = createFormatEditor(store, { renderEditors: { '*.ejs': createEjsFormat({ compiledTemplates: true }) } });
files.copyTpl('templates/**', 'app', { name: 'app' }); // `.ejs` templates rendered by this package, the others by mem-fs-editor
```

## Rendering

As mem-fs-editor's `copyTpl()` does:

- The contents are rendered with the template as `filename`, so includes resolve relative to it.
- The destination path is rendered too when it has the EJS opening delimiter, and loses a `.ejs` extension unless the destination given ends with `.ejs`.
- Binary files are copied as they are.
- `render()` refuses the async mode; `renderAsync()` renders with it when `renderOptions.async` is set.
- A template is compiled once for the renders of the same contents with the same EJS options, in every format of the process: up to 2000 compiled templates are kept, the least recently used dropped first. `renderOptions.context` is applied at each render, so renders with different contexts share a compilation. The includes are compiled the same way, their file read at each include, unless `renderOptions.includer` is given. The async mode, and the deprecated `scope` option, compile at each render, as `ejs.render()` does. The templates are rendered by an EJS instance of this package, so the `ejs.cache` of the process is left as it is.

Options: `createEjsEditor(editor, { renderOptions })`, or `createEjsFormat({ renderOptions })`, for every render, and `{ renderOptions }` in each call, over them.

## Compiled templates

With `compiledTemplates: true`, a template with a compiled file next to it on disk, `<template>.cjs`, is rendered by that file instead of EJS, so a package can publish its templates compiled.

- The compiled file is a CommonJS module exporting the function EJS compiles the template to, `function (locals, escapeFn, include)`; `compileTemplate(text, options)` gives its contents, with the options it was compiled with.
- The EJS options that change the compiled function (`localsName`, `_with`, `strict`, the delimiters and `rmWhitespace`) must be the same in the render: else the render throws, as the compiled function cannot apply them. A compiled file without its options is taken as compiled with EJS's defaults.
- The data, `this` (`renderOptions.context`) and the escape of `<%= %>` are EJS's.
- The includes of a compiled template must be compiled templates, relative to the including file, or in the `renderOptions.root` folders when absolute. Including a template that is not compiled throws.

`compiledTemplatePath()`, `isCompiledTemplate()` and `renderCompiledTemplate()` are exported as well.

## License

MIT © [The Yeoman Team](http://yeoman.io)

[npm-image]: https://badge.fury.io/js/@yeoman%2Fejs-editor.svg
[npm-url]: https://npmjs.org/package/@yeoman/ejs-editor
