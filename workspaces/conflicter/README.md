# @yeoman/conflicter

[![NPM version][npm-image]][npm-url]
[![NPM Test](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml/badge.svg)](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml)

> File conflict resolution for yeoman's generator/environment stack

Intended for internal yeoman generator/environment stack use.

## Usage

Commit the pending files of a mem-fs store through the conflicter:

```js
import { createConflicterFilter, createConflicterTransforms } from '@yeoman/conflicter';
import { createCommitTransform } from '@yeoman/conflicter/commit';

const options = { cwd, force, skipYoResolve, yoResolveFileName: '.yo-resolve' };
await store.pipeline({ filter: createConflicterFilter(options) }, ...createConflicterTransforms(adapter, options), createCommitTransform());
```

The transforms, in their order:

- the status given by the `.yo-resolve` files, unless `skipYoResolve`;
- `.yo-rc.json`, `.yo-rc-global.json` and the `.yo-resolve` files forced;
- the conflicter, which appends the ignored files to the `.yo-resolve` file of the `cwd`.

A file refused, by the answer of the user or by a `.yo-resolve` file, is not written, and the file of the store gets the contents and the mode of the one on the disk: a transform or a generator reading it later reads the file that was kept. A refused file that is not on the disk stays in the store as it was generated. With `dryRun`, no file of the store is changed.

In a `.yo-resolve` file, `keep` and `skip` both refuse the file:

```
src/main.js skip
src/config/** keep
```

`skip`, the default of a line without a status, is what the conflicter writes for a file the user ignores. A version up to 4.7.0 doesn't know `keep`, and overwrites the file without asking: don't use it in a project generated with one of them too.

The filter takes the pending files and the `.yo-resolve` files. It is optional: each transform checks only the pending files, and forwards any other file untouched, a status set on it included, to the commit, which clears its state.

`createCommitTransform()`, imported from `@yeoman/conflicter/commit`, commits each file to the disk, one at a time and in the order they come, as the commit of mem-fs-editor does: a modified file is written, a deleted one that exists on disk is removed, and both are marked committed. Any other file, like one the conflicter skipped, has its state cleared. With `{ write: false }`, nothing is written nor removed, and the files are marked committed only, for a commit in memory. A deleted file is still looked up on the disk, as mem-fs-editor does: one that is not there, like in a generation in memory, has its state cleared without a commit.

### Commit some files first

`createBlockingCommitTransform()` of a `Conflicter` commits the files of its filter, through the conflicter, and blocks the others until then. The next transforms read the files that were kept, written or refused, from the disk or from the store. For example, a formatter reads its configuration from files of the same commit, which the user can refuse at a conflict:

```js
import { Conflicter, createYoResolveTransform, forceYoFiles } from '@yeoman/conflicter';
import { createCommitTransform } from '@yeoman/conflicter/commit';

const conflicter = new Conflicter(adapter, options);
const isConfiguration = file => ['.prettierrc', 'pyproject.toml'].includes(path.basename(file.path));

await store.pipeline(
  createYoResolveTransform(),
  forceYoFiles(),
  conflicter.createBlockingCommitTransform({ filter: isConfiguration, transforms: [createFormatter()] }),
  createFormatter(), // reads the configurations, for the others
  conflicter.createTransform(),
  createCommitTransform(),
);
```

- Every file is held until the last one came. The files of the filter are then committed and forwarded, no longer pending, and the others after them, untouched.
- Use the same `Conflicter` for both transforms: an answer to overwrite all the files holds in both.
- The `.yo-resolve` file of the `cwd` is committed with the files of the filter. Give the same `yoResolveFileName` to both transforms when it has another name.
- The filter gets the file of the store, not only its path, and takes every file the next transforms read, like the ones a configuration loads.
- `transforms` run on the files of the filter only, and on the `.yo-resolve` file, before the conflicter, for a conflict to compare the files as they would be written. A formatter there reads the configuration of that moment, which the user can still refuse.
- A stream goes in one pipeline only: create another formatter for the others, after the transform. It gets the files of the filter too, no longer modified, which the file transforms of this package skip by default.
- Files can depend on files of the filter too: chain a transform for each step, like the `.gitattributes` file first, then the configurations.
- Give it the options of the commit of the others in `commit`, like `{ write: false }` for a commit in memory.
- A transform between the conflicter and the commit gets the files of the filter already committed: read `committed` and `stateCleared`, no longer `state`.
- With `ignoreWhitespace`, a file differing from the disk only by whitespace is not written, and stays in the store as it was generated: read it from the disk.
- When the user aborts at a later conflict, the files of the filter are already written.
- With `dryRun`, nothing is written, and the files of the filter stay in the store as they were generated.

## File state

The conflicter and the commit read and write the state of a file of the store on the fields mem-fs and mem-fs-editor use (`state`, `stateCleared`, `committed`, `isNew`), so the files stay compatible with an editor sharing the store.

The passes the file transforms record on a file, in its `conflicterState`, are kept until its next commit, in the order they ran. When the file is committed, or cleared without a commit, they are moved with its state to its `conflicterHistory`, which keeps the last 2 clears, the oldest first; when a pass recorded contents, the entry keeps the contents the file had at the clear too, the output of its last pass. A file without state keeps no entry, and its passes are dropped:

```js
file.conflicterHistory;
// [{ state: 'modified', committed: true, passes: [{ name: 'formatter', changed: true, contents: <before> }], contents: <after> }]
```

A store lasts one generation, which commits a file a few times, and a reader needs its last clear: 2 keeps the one before it too, without holding the contents of every pass of a long run.

A `conflicterState` is dropped when a commit which doesn't know it, like `commit()` of mem-fs-editor, cleared the file since it was set.

## File transforms

A transform of a commit is made from a function of a file, with a name, with these functions of `@yeoman/conflicter/commit`:

- `createParallelFileTransform(name, fn, options)` calls the function on the files concurrently, as p-transform does, and forwards them as their call ends, in no order;
- `createFileTransform(name, fn, options)` calls it on one file at a time, in the order they come, for a function that can't run on several files at once, like a formatter keeping a state of its own.

The function is called on the modified files, those of `options.filter` among them when it is given; with `options.modifiedOnly: false` it is called on every file, or on every file of the filter, like the commit does. The others are forwarded as they are. Both functions give a Node `Duplex` stream, which also goes in `store.pipeline()`. A file is forwarded unless the function returns `false`, which holds it back: `options.flush(push)`, called once every file went through, can forward it then. The conflicter and the commit transforms of this package are made this way.

With `options.record`, the transform adds its pass at the end of the passes of each file it is called on: its name, whether it changed the contents, and the contents the file had before it when it changed them and `record.contents` is set. A file it was not called on, out of the filter, gets no pass. At the next commit of the file, the passes move to its `conflicterHistory`:

```js
import { createParallelFileTransform, getFileStatePasses, getFileStatePass } from '@yeoman/conflicter/commit';

const transform = createParallelFileTransform(
  'formatter',
  async file => {
    file.contents = Buffer.from(await format(file.contents.toString()));
  },
  { record: { contents: true } },
);

getFileStatePasses(file); // [{ name: 'formatter', changed: true, contents: <the contents before the formatter> }], until the next commit
getFileStatePass(file, 'formatter'); // the last pass of the formatter
file.conflicterHistory; // [{ state: 'modified', committed: true, passes: [{ name: 'formatter', … }] }], after it
```

The conflicter can give how the transforms of a commit record, from its `record` option, for them to share it:

```js
const conflicter = new Conflicter(adapter, { record: { contents: true } });
const transform = createParallelFileTransform('formatter', format, { ...conflicter.getTransformOptions(), filter });
```

With it, the conflicter records its own pass, named `conflicter`, on the files it changes the contents of: the `.yo-resolve` file it appends the ignored files to, and a refused file given its contents on the disk, whose pass moves to its `conflicterHistory` at once, with `committed: false`.

A transform run again on a file adds another pass, after the ones before it. The contents are compared as buffers, and the contents before are the buffer the file had: a function changes the contents by giving the file a new buffer, not by writing into the one it has, which would change the contents recorded before it too.

## License

MIT © [The Yeoman Team](http://yeoman.io)

[npm-image]: https://badge.fury.io/js/@yeoman%2Fconflicter.svg
[npm-url]: https://npmjs.org/package/@yeoman/conflicter
