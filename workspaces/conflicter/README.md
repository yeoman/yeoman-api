# @yeoman/conflicter

[![NPM version][npm-image]][npm-url]
[![NPM Test](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml/badge.svg)](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml)

> File conflict resolution for yeoman's generator/environment stack

Intended for internal yeoman generator/environment stack use.

## Usage

Commit the pending files of a mem-fs store through the conflicter:

```js
import { createCommitTransform, createConflicterFilter, createConflicterTransforms } from '@yeoman/conflicter';

const options = { cwd, force, skipYoResolve, yoResolveFileName: '.yo-resolve' };
await store.pipeline({ filter: createConflicterFilter(options) }, ...createConflicterTransforms(adapter, options), createCommitTransform());
```

The transforms, in their order:

- the status given by the `.yo-resolve` files, unless `skipYoResolve`;
- `.yo-rc.json`, `.yo-rc-global.json` and the `.yo-resolve` files forced;
- the conflicter, which appends the ignored files to the `.yo-resolve` file of the `cwd`.

The filter takes the pending files and the `.yo-resolve` files.

`createCommitTransform()` commits each file to the disk, as the commit of mem-fs-editor does: a modified file is written, a deleted one that exists on disk is removed, and both are marked committed. Any other file, like one the conflicter skipped, has its state cleared.

## File state

The state of a file of the store is read and written with `setFileState()`, `isFilePending()`, `clearFileState()`, `markCommitted()` and `resetFile()`, on the fields mem-fs and mem-fs-editor use (`state`, `stateCleared`, `committed`, `isNew`).

A tool sharing the store can keep, under a key of its own, what is valid until the next commit of a file only:

```js
import { getConflicterState, setConflicterState } from '@yeoman/conflicter';

setConflicterState(file, { myTool: { reason: 'generated' } });
getConflicterState(file)?.myTool;
```

When the file is committed, or cleared without a commit, its `conflicterState` is moved with its state to its `conflicterHistory`, which keeps the last 2 clears, the oldest first:

```js
file.conflicterHistory;
// [{ myTool: { reason: 'generated' }, state: 'modified', committed: true }]
```

A `conflicterState` is dropped when a commit which doesn't know it, like `commit()` of mem-fs-editor, cleared the file since it was set.

## File transforms

A transform of a commit is made from a function of a file, with a name:

- `createParallelFileTransform(name, fn, options)` calls the function on the files concurrently, as p-transform does, and forwards them as their call ends, in no order;
- `createFileTransform(name, fn, options)` calls it on one file at a time, in the order they come, for a function that can't run on several files at once, like a formatter keeping a state of its own.

The function is called on the modified files, or on the files of `options.filter`; the others are forwarded as they are. A file is forwarded unless the function returns `false`, which holds it back: `options.flush(push)`, called once every file went through, can forward it then. The conflicter and the commit transforms of this package are made this way.

With `options.record`, the transform records its pass in the conflicter state of each file whose contents it changes, under its name, with the contents the file had before it when `record.contents` is set. At the next commit of the file, the record moves to its `conflicterHistory`:

```js
import { createParallelFileTransform, getFileStateRecord } from '@yeoman/conflicter';

const transform = createParallelFileTransform(
  'formatter',
  async file => {
    file.contents = Buffer.from(await format(file.contents.toString()));
  },
  { record: { contents: true } },
);

getFileStateRecord(file, 'formatter'); // { contents: <the contents before the formatter> }, until the next commit
file.conflicterHistory; // [{ formatter: { contents: … }, state: 'modified', committed: true }], after it
```

The conflicter can give how the transforms of a commit record, from its `record` option, for them to share it:

```js
const conflicter = new Conflicter(adapter, { record: { contents: true } });
const transform = createParallelFileTransform('formatter', format, { ...conflicter.getTransformOptions(), filter });
```

A pass whose contents are equal to the ones the file had is not recorded, and a later pass of the same name replaces the record. `recordFileState(file, name, contents)` records a pass from any transform.

## License

MIT © [The Yeoman Team](http://yeoman.io)

[npm-image]: https://badge.fury.io/js/@yeoman%2Fconflicter.svg
[npm-url]: https://npmjs.org/package/@yeoman/conflicter
