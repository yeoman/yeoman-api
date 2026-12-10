# @yeoman/storage

[![NPM version][npm-image]][npm-url]
[![NPM Test](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml/badge.svg)](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml)

> Objects bound to the files of a mem-fs store

A storage is the value of a file of a [mem-fs](https://github.com/SBoudrias/mem-fs) store as an object: reads come from the file, and changes at any depth are written to it through the editor. The format is yours: the package parses and writes nothing by itself. It is the `parse`, `stringify` and `empty` of a merge format of [`@yeoman/format-editor`](../format-editor), so a merge format with them, as its `jsonFormat()`, is the format of a storage.

```js
import { createStorage } from '@yeoman/storage';

const json = {
  parse: ({ contents }) => JSON.parse(contents.toString()),
  stringify: value => `${JSON.stringify(value, null, 2)}\n`,
};

const pkg = createStorage(editor, 'package.json', { format: json });
pkg.value.scripts.build = 'tsc'; // written to package.json in the store

const config = pkg.child('config');
config.value.port = 8080; // creates `config` when missing

pkg.batch(value => {
  value.name = 'app';
  value.version = '1.0.0';
}); // written once
```

## API

### `createStorage(editor, filepath, { format, persist })`

- `editor`: a mem-fs-editor, or any object with `write(filepath, contents)` and `store.get(filepath).contents`.
- `format.parse({ path, contents })`: the value of the file, `contents` being a `Buffer`.
- `format.stringify(value)`: the contents of the file, a string or a `Buffer`. It is called with the value alone: a format with options is given with them applied.
- `format.empty()`: the value of a file that doesn't exist, `{}` by default.

`parse` and `stringify` are optional in the type, as in a merge format, and both needed: `createStorage()` throws without one.

With a format editor, the format of a file is the one of its merge editor, so the storage and `merge()` read and write the file the same way:

```js
const pkg = createStorage(files, 'package.json', { format: files.mergeEditorFor('package.json').format });
```

- `persist`: `'mutation'` (default) writes after each change, or once at the end of `batch()`; `'manual'` writes on `flush()`.

The storage has:

- `value`: the proxy of the value.
- `child(path)`: a storage on a key, or on a path given as an array of keys, sharing the file and its cache.
- `snapshot()`: a detached copy of the value.
- `batch(callback)`: runs `callback(value)` and writes the file once.
- `flush()`: writes the changes not written yet.

## Behavior

- **One value per file.** Storages of the same store, file and format share the value and its cache, whichever editor created them, so the file is parsed once after each write.
- **Someone else writing the file.** The storage compares the contents of the file in the store with the ones it read or wrote, by identity: mem-fs-editor gives a file new contents on every write that changes it, and so does a pipeline transform assigning `file.contents`. Other contents are parsed again, and the changes not written yet (in a batch or with `'manual'`) are dropped. No listener is used: the store's `'change'` event is not emitted when a transform changes the contents of a file.
- **Path-based proxies.** A proxy resolves its object from the current value on every access, so a proxy taken before someone else wrote the file follows the file afterwards. If the object at its path changed between an array and an object, the former proxy throws, and the storage gives a new one.
- **Own values only.** A path follows the own properties of the objects of the file: an inherited one, as `toString` or `constructor`, is read as missing and written as a property of the file. `__proto__` is no key of a storage: `child()` refuses it in a path, and a proxy gives none and refuses to set it. So a path or a key coming from a file cannot reach `Object.prototype`.
- **Assigning a proxy** stores the object it stands for, and so does a proxy inside an array or a plain object assigned, at any depth: it is replaced by its object in the value given. Other values are stored by reference, not copied: a change made to one afterwards, not through the storage, is in the value but is written with the next change only, so make such changes in a `batch()`.
- **Arrays.** `push`, `splice` and the other array methods work; with `'mutation'`, each element they change is a write, so use `batch()` for several.

## License

MIT © [The Yeoman Team](http://yeoman.io)

[npm-image]: https://badge.fury.io/js/@yeoman%2Fstorage.svg
[npm-url]: https://npmjs.org/package/@yeoman/storage
