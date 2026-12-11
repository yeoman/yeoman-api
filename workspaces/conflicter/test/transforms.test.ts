import assert from 'node:assert';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'expect-node';
import { passthrough, pipeline } from '@yeoman/transform';
import { TestAdapter } from '@yeoman/adapter/testing';
import { type ConflicterFile } from '../src/conflicter.ts';
import { type ConflicterTransformsOptions, createConflicterFilter, createConflicterTransforms } from '../src/transform.ts';

const yoResolveRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'yo-resolve');

const pendingFile = (name: string): ConflicterFile => ({
  state: 'modified',
  isNew: true,
  path: path.join(yoResolveRoot, name),
  contents: Buffer.from('content'),
});

const commit = async (files: ConflicterFile[], options: ConflicterTransformsOptions = {}) => {
  const forwarded: ConflicterFile[] = [];
  // The transforms are streams, typed as the functions mem-fs also takes.
  await pipeline([
    Readable.from(files),
    ...createConflicterTransforms(new TestAdapter(), { cwd: yoResolveRoot, ...options }),
    passthrough((file: ConflicterFile) => {
      forwarded.push(file);
    }),
  ] as any[]);
  return forwarded;
};

describe('createConflicterTransforms()', () => {
  it('should skip the files the .yo-resolve file skips', async () => {
    const toSkip = pendingFile('root-to-skip');
    const other = pendingFile('other');

    await commit([toSkip, other]);

    assert.equal(toSkip.state, undefined);
    assert.equal(toSkip.stateCleared, 'modified');
    assert.equal(other.state, 'modified');
  });

  it('should not read the .yo-resolve files with skipYoResolve', async () => {
    const toSkip = pendingFile('root-to-skip');

    await commit([toSkip], { skipYoResolve: true });

    assert.equal(toSkip.state, 'modified');
    assert.equal(toSkip.stateCleared, undefined);
  });

  it('should force the .yo-resolve file, which exists with other contents', async () => {
    // With bail, a conflict throws.
    await commit([pendingFile('.yo-resolve')], { bail: true, skipYoResolve: true });
    await assert.rejects(
      commit([pendingFile('.yo-resolve')], { bail: true, skipYoResolve: true, yoResolveFileName: '.yo-resolve-custom' }),
    );
  });

  it('should read, force and write the .yo-resolve files with their name', async () => {
    const defaultToSkip = pendingFile('root-to-skip');
    const ignored: ConflicterFile = { ...pendingFile('ignored'), conflicter: 'ignore' };
    const yoResolve = pendingFile('.yo-resolve-custom');

    const forwarded = await commit([defaultToSkip, ignored, yoResolve], { bail: true, yoResolveFileName: '.yo-resolve-custom' });

    // The .yo-resolve-custom file forces root-to-skip, which the .yo-resolve file skips.
    assert.equal(defaultToSkip.state, 'modified');
    assert.equal(defaultToSkip.stateCleared, undefined);
    assert.equal(yoResolve.state, 'modified');
    assert.equal(yoResolve.contents?.toString(), 'contentignored skip\n');
    assert.equal(forwarded.at(-1), yoResolve);
  });
});

describe('createConflicterFilter()', () => {
  const file = (filePath: string, state?: 'modified') => ({ path: path.join(yoResolveRoot, filePath), state }) as ConflicterFile;

  it('should take the pending files and the .yo-resolve files', () => {
    const filter = createConflicterFilter();
    assert.equal(filter(file('pending', 'modified')), true);
    assert.equal(filter(file('committed')), false);
    assert.equal(filter(file('sub/.yo-resolve')), true);
    assert.equal(filter(file('.yo-resolve-custom')), false);
  });

  it('should take the .yo-resolve files with their name', () => {
    const filter = createConflicterFilter({ yoResolveFileName: '.yo-resolve-custom' });
    assert.equal(filter(file('.yo-resolve-custom')), true);
    assert.equal(filter(file('.yo-resolve')), false);
  });
});
