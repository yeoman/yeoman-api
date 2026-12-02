# @yeoman/format-editor

[![NPM version][npm-image]][npm-url]
[![NPM Test](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml/badge.svg)](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml)

> Typed render and merge editors over a mem-fs-editor

Editors of formats over a mem-fs-editor, typed by the data they render and the value they merge. A format is a few functions; the package has no dependency, and takes any mem-fs-editor.

- `RenderEditor`: `render()` and `renderAsync()`, which render templates to their destinations.
- `MergeEditor`: `merge()`, which merges a value into a file.
- `FormatEditor`: the render editors and the merge editors of a project, chosen by file name, with `read()`, `edit()` and JSON built in.

```ts
import { createFormatEditor } from '@yeoman/format-editor';
import { createEjsEditor } from '@yeoman/ejs-editor';

const files = createFormatEditor(editor, {
  renderEditors: { '*.ejs': createEjsEditor(editor) }, // by the template
  mergeEditors: { '*.yml': yamlEditor, 'tsconfig.*.json': jsoncEditor }, // by the file; `*.json` is built in
});

files.render('templates/**', 'app', { name: 'app' }); // `.ejs` templates rendered with EJS, the other files copied
const config = files.read<Config>('config.json', defaults);
files.merge('config.json', { server: { port: 8080 } }); // merged deeply into the current contents, pending writes included
files.edit('README.md', contents => `${contents}\n## Usage\n`);
```

## API

### Formats

A render format:

- `render(file, data, options)`: renders a template, returning `{ contents, path? }`; enables `render()`. `file` is `{ sourcePath, destinationPath, to, contents }`: `to` is the destination given to the method.
- `renderAsync(file, data, options)`: the same, may return a promise; used by `renderAsync()`, which uses `render` without it.

A merge format:

- `parse({ path, contents })`: the value of a file; enables `read()` of a format editor.
- `stringify(value, options)`: the contents of a value.
- `merge({ path, contents }, value, options)`: the new contents of a file with the value merged, `contents` being undefined when it doesn't exist. Implemented by a format that keeps what parsing loses, like the comments of JSONC or YAML. Without it, `merge()` parses the file, merges with `deepMerge()` and stringifies the result.

A method whose function the format lacks throws.

### `new RenderEditor(editor, format)`

- `render(from, to, data, { renderOptions, ...copyOptions })`: copies with the editor's `copy()`, each file rendered. `path` defaults to the destination path.
- `renderAsync(from, to, data, options)`: the same with the editor's `copyAsync()`.

### `new MergeEditor(editor, format)`

- `merge(filepath, value, options)`: merges the value into the file, with its current contents in the store, and creates it from the value when it doesn't exist. Every property of the value is optional, at every level.

### `createJsonEditor(editor)`

A `MergeEditor` of JSON files (`jsonFormat()`), with no `merge` of its own, so `merge()` uses `deepMerge()`: `JSON.parse()`, and `JSON.stringify()` indented by `options.space` (2 by default) with a final new line.

### `createFormatEditor(editor, { renderEditors, mergeEditors })`

A `FormatEditor`. The editors are given by a pattern of the file name, without its folder: `*` matches any characters, and anything else itself, as in `*.ejs`, `*.json`, `tsconfig.json` or `tsconfig.*.json`. The most specific matching pattern, the one with the most characters other than `*`, is used, the first registered among equally specific ones.

- `renderEditors`: matched by the template, the source.
- `mergeEditors`: matched by the file, the destination. A JSON editor for `*.json` is used when none matches.

The methods:

- `render(from, to, data, options)` and `renderAsync(...)`: render each template with the render editor of its source; a template without one is copied as it is.
- `merge(filepath, value, options)`: merges with the merge editor of the file; a file without one throws.
- `read(filepath, defaults)`: the file parsed by its merge editor, or `defaults` when it doesn't exist.
- `edit(filepath, options?, ...callbacks)`: edits the file with callbacks `(contents, filepath) => contents`, each getting what the previous one returned, from the current contents in the store (pending writes included), and writes the result once. At least one callback is required. A missing file throws, unless `options.create` is set, which edits an empty file, or `options.ignoreNonExisting`, which does nothing.
- `renderEditorFor(filepath)` and `mergeEditorFor(filepath)`: the editor a file gets.
- `registerRenderEditor(pattern, renderEditor)` and `registerMergeEditor(pattern, mergeEditor)`: register an editor, as the options do. They return the format editor.

### `deepMerge(target, source)`

A new value: plain objects merged at every level, any other value of `source`, an array included, replacing the target's, and an undefined one keeping it. As `extendJSON()` of mem-fs-editor, it replaces arrays and ignores a `__proto__` key of `source`; unlike it, an undefined value keeps the target's instead of removing it.

## License

MIT © [The Yeoman Team](http://yeoman.io)

[npm-image]: https://badge.fury.io/js/@yeoman%2Fformat-editor.svg
[npm-url]: https://npmjs.org/package/@yeoman/format-editor
