# @yeoman/ejs-format

[![NPM version][npm-image]][npm-url]
[![NPM Test](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml/badge.svg)](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml)

> The EJS render format of a format editor, with compiled templates

A render format of [`@yeoman/format-editor`](../format-editor), rendering templates with [EJS](https://ejs.co). The EJS version is this package's, not the editor's: a mem-fs-editor without templates, or of any version, works.

```js
import { createFormatEditor } from '@yeoman/format-editor';
import { createEjsFormat } from '@yeoman/ejs-format';

const files = createFormatEditor(store, { renderEditors: { '*.ejs': createEjsFormat() } });
files.copyTpl('templates/**', 'app', { name: 'app' }); // `.ejs` templates rendered by this package, the others by mem-fs-editor
```

Over any editor of the store, with `render()` and `renderAsync()`, it is given to a `RenderEditor` of `@yeoman/format-editor`:

```js
import { RenderEditor } from '@yeoman/format-editor';
import { createEjsFormat } from '@yeoman/ejs-format';

const ejsEditor = new RenderEditor(editor, createEjsFormat());
ejsEditor.render('templates/**', 'app', { name: 'app' });
await ejsEditor.renderAsync('templates/**', 'app', { name: 'app' });
```

## Rendering

As mem-fs-editor's `copyTpl()` does:

- The contents are rendered with the template as `filename`, so includes resolve relative to it.
- The destination path is rendered too when it has the EJS opening delimiter, and loses a `.ejs` extension unless the destination given ends with `.ejs`.
- Binary files are copied as they are.
- `render()` refuses the async mode; `renderAsync()` renders with it when `renderOptions.async` is set.
- A template is compiled once for the renders of the same contents with the same EJS options, in every format of the process: up to 2000 compiled templates are kept, the least recently used dropped first. `renderOptions.context` is applied at each render, so renders with different contexts share a compilation. The includes are compiled the same way, their file read at each include, unless `renderOptions.includer` is given. The async mode, and the deprecated `scope` option, compile at each render, as `ejs.render()` does. The templates are rendered by an EJS instance of this package, so the `ejs.cache` of the process is left as it is.

Options: `createEjsFormat({ renderOptions })` for every render, and `{ renderOptions }` in each call, over them.

## Compiled templates

A template with a compiled file next to it on disk, `<template>.cjs`, is rendered by that file instead of EJS, so a package can publish its templates compiled. `compiledTemplates: false` renders every template with EJS, ignoring the compiled files.

- The compiled file is a CommonJS module exporting the function EJS compiles the template to, `function (locals, escapeFn, include)`; `compileTemplate(text, options)`, imported from `@yeoman/ejs-format/compile`, gives its contents, with the options it was compiled with.
- The EJS options that change the compiled function (`localsName`, `_with`, `strict`, the delimiters and `rmWhitespace`) must be the same in the render: else the render throws, as the compiled function cannot apply them. A compiled file without its options is taken as compiled with EJS's defaults.
- The data, `this` (`renderOptions.context`) and the escape of `<%= %>` are EJS's.
- The includes of a compiled template must be compiled templates, relative to the including file, or in the `renderOptions.root` folders when absolute. Including a template that is not compiled throws.

## License

MIT © [The Yeoman Team](http://yeoman.io)

[npm-image]: https://badge.fury.io/js/@yeoman%2Fejs-format.svg
[npm-url]: https://npmjs.org/package/@yeoman/ejs-format
