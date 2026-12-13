# @yeoman/format-editor

[![NPM version][npm-image]][npm-url]
[![NPM Test](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml/badge.svg)](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml)

> A mem-fs-editor with typed render and merge editors

Editors of formats over a mem-fs-editor, typed by the data they render and the value they merge. A format is a few functions. `mem-fs-editor` is a peer dependency, and so is `mem-fs`, optionally: only its types are used, and the store is the one of whoever creates it.

- `RenderEditor`: `render()` and `renderAsync()`, which render templates to their destinations.
- `MergeEditor`: `merge()`, which merges a value into a file.
- `FormatEditor`: a `MemFsEditor` with the render editors and the merge editors of a project, chosen by file name, with `parse()`, `merge()`, `edit()` and JSON built in. It extends mem-fs-editor's class and keeps its API and behavior, so it is used wherever the editor is: templates are rendered with `copyTpl()` and `copyTplAsync()`, by the render editor of each one, or by mem-fs-editor without one.

```ts
import { createFormatEditor } from '@yeoman/format-editor';
import { createEjsFormat } from '@yeoman/ejs-format';

const files = createFormatEditor(store, {
  renderEditors: { '*.ejs': createEjsFormat() }, // by the template
  mergeEditors: { '*.yml': yamlFormat, 'tsconfig.*.json': jsoncFormat }, // by the file; `*.json` is built in
});

files.write('config.json', '{}'); // every method of mem-fs-editor

files.copyTpl('templates/**', 'app', { name: 'app' }); // `.ejs` templates rendered by the format, the others by mem-fs-editor
const config = files.parse<Config>('config.json', defaults);
files.merge('config.json', { server: { port: 8080 } }); // merged deeply into the current contents, pending writes included
files.edit('README.md', contents => `${contents}\n## Usage\n`);
```

## API

### Formats

A render format:

- `render(file, data, options)`: renders a template, returning `{ contents, path? }`; enables `render()` of a render editor and `copyTpl()` of a format editor. `file` is `{ sourcePath, destinationPath, to, contents }`: `to` is the destination given to the method.
- `renderAsync(file, data, options)`: the same, may return a promise; used by `renderAsync()` and `copyTplAsync()`, which use `render` without it.

A merge format:

- `parse({ path, contents })`: the value of a file; enables `parse()` of a format editor.
- `stringify(value, options)`: the contents of a value.
- `empty()`: the value of a file that doesn't exist, which a value is merged into: a new value at each call, as `mergeValue` may change it. Without it, the file is created from the value merged. It is not used with `merge`, which gets undefined contents, nor by `parse()` of a format editor, which returns its `defaults`.
- `mergeValue(current, value)`: the value of the file with the value merged, which may be `current`, changed. Implemented by a format whose value merged is not a part of the value of the file, as the dependencies to add to a build file, or is merged its own way. Without it, `deepMerge()` is used. A file that doesn't exist needs `empty()`.
- `merge({ path, contents }, value, options)`: the new contents of a file with the value merged, `contents` being undefined when it doesn't exist. Implemented by a format that keeps what parsing loses, like the comments of JSONC or YAML. Without it, `merge()` parses the file, merges with `mergeValue`, or `deepMerge()`, and stringifies the result.

A merge format is typed by the value of the file, the options of `stringify` and `merge`, and the value merged, a part of the value of the file by default: `MergeFormat<Value, Options, Merged>`. A format with another value merged must have `mergeValue` or `merge`: `deepMerge()` merges only a part of the value of the file.

A method whose function the format lacks throws.

### `new RenderEditor(editor, format)`

- `render(from, to, data, { renderOptions, ...copyOptions })`: copies with the editor's `copy()`, each file rendered. `path` defaults to the destination path.
- `renderAsync(from, to, data, options)`: the same with the editor's `copyAsync()`.

### `new MergeEditor(editor, format)`

- `merge(filepath, value, options)`: merges the value into the file, with its current contents in the store, and creates it from the value when it doesn't exist, or merges into the `empty()` value of the format. Every property of the value is optional, at every level, unless the format merges another value.

### `createJsonEditor(editor)`

A `MergeEditor` of JSON files (`jsonFormat()`), with no `merge` of its own, so `merge()` uses `deepMerge()`: `JSON.parse()`, and `JSON.stringify()` indented by `options.space` (2 by default) with a final new line.

### `createTextMergeFormat(format)`

A merge format from a text format, `{ parse(text), stringify(value, { originalText, space }) }`: the value is merged with `deepMerge()` into the value parsed from the file, and written by the format with the text of the file, which it patches to keep what parsing loses. A file that doesn't exist, or is empty, is written from the value merged, and a file the format cannot parse is refused.

The `json` option of mem-fs-editor is a text format, as `jsonc` of [`@mem-fs/jsonc`](https://www.npmjs.com/package/@mem-fs/jsonc), which keeps the comments of a file:

```js
import { createFormatEditor, createTextMergeFormat } from '@yeoman/format-editor';
import { jsonc } from '@mem-fs/jsonc';

const tsconfig = createTextMergeFormat(jsonc);
const files = createFormatEditor(store, { mergeEditors: { 'tsconfig.json': tsconfig, 'tsconfig.*.json': tsconfig } });

files.merge('tsconfig.json', { compilerOptions: { strict: true } }); // the other JSON files stay plain JSON
```

`@mem-fs/jsonc` has mem-fs-editor 13 as a peer dependency.

### `createFormatEditor(store, { renderEditors, mergeEditors })`

A `FormatEditor` of a mem-fs store: a `MemFsEditor`, with its methods, and the ones below. An editor is given as a format, which the format editor edits itself, or as a `RenderEditor` or `MergeEditor` over any editor of the store. The editors are given by a pattern of the file name, without its folder: `*` matches any characters, and anything else itself, as in `*.ejs`, `*.json`, `tsconfig.json` or `tsconfig.*.json`. The most specific matching pattern, the one with the most characters other than `*`, is used, the last registered among equally specific ones: an editor registered for a pattern replaces the one registered before for it.

- `renderEditors`: matched by the template, the source.
- `mergeEditors`: matched by the file, the destination. A JSON editor for `*.json` is used when none matches.

The methods:

- `copyTpl(from, to, data, options)` and `copyTplAsync(...)`: mem-fs-editor's, with each template rendered by the render editor of its source, which gets the data and `options.transformOptions`. A template without one is rendered by mem-fs-editor, so an editor without render editors renders as mem-fs-editor does.
- `merge(filepath, value, options)`: merges with the merge editor of the file; a file without one throws.
- `parse(filepath, defaults)`: the file parsed by its merge editor, or `defaults` when it doesn't exist. `read()` is mem-fs-editor's.
- `edit(filepath, options?, ...callbacks)`: edits the file with callbacks `(contents, filepath) => contents`, each getting what the previous one returned, from the current contents in the store (pending writes included), and writes the result once. At least one callback is required. A missing file throws, unless `options.create` is set, which edits an empty file, or `options.ignoreNonExisting`, which does nothing.
- `renderEditorFor(filepath)` and `mergeEditorFor(filepath)`: the editor a file gets.
- `register({ renderEditors, mergeEditors })`: registers the editors, or the formats, of the options, after the ones of `createFormatEditor()`. It returns the format editor.
- `registerRenderEditor(pattern, renderEditor)` and `registerMergeEditor(pattern, mergeEditor)`: register one editor, or format. They return the format editor.

### `deepMerge(target, source)`

A new value: plain objects merged at every level, any other value of `source`, an array included, replacing the target's, and an undefined one keeping it. As `extendJSON()` of mem-fs-editor, it replaces arrays and ignores a `__proto__` key of `source`; unlike it, an undefined value keeps the target's instead of removing it.

## License

MIT © [The Yeoman Team](http://yeoman.io)

[npm-image]: https://badge.fury.io/js/@yeoman%2Fformat-editor.svg
[npm-url]: https://npmjs.org/package/@yeoman/format-editor
