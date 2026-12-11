# @yeoman/conflicter

[![NPM version][npm-image]][npm-url]
[![NPM Test](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml/badge.svg)](https://github.com/yeoman/yeoman-api/actions/workflows/ci.yml)

> File conflict resolution for yeoman's generator/environment stack

Intended for internal yeoman generator/environment stack use.

## Usage

Commit the pending files of a mem-fs store through the conflicter:

```js
import { createConflicterFilter, createConflicterTransforms } from '@yeoman/conflicter';
import { createCommitTransform } from 'mem-fs-editor/transform';

const options = { cwd, force, skipYoResolve, yoResolveFileName: '.yo-resolve' };
await store.pipeline({ filter: createConflicterFilter(options) }, ...createConflicterTransforms(adapter, options), createCommitTransform());
```

The transforms, in their order:

- the status given by the `.yo-resolve` files, unless `skipYoResolve`;
- `.yo-rc.json`, `.yo-rc-global.json` and the `.yo-resolve` files forced;
- the conflicter, which appends the ignored files to the `.yo-resolve` file of the `cwd`.

The filter takes the pending files and the `.yo-resolve` files.

## License

MIT © [The Yeoman Team](http://yeoman.io)

[npm-image]: https://badge.fury.io/js/@yeoman%2Fconflicter.svg
[npm-url]: https://npmjs.org/package/@yeoman/conflicter
