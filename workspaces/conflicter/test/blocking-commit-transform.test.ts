import assert from 'node:assert';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'expect-node';
import { passthrough, pipeline } from '@yeoman/transform';
import { TestAdapter } from '@yeoman/adapter/testing';
import { createCommitTransform } from '../src/commit.ts';
import { Conflicter, type ConflicterFile, type ConflicterOptions } from '../src/conflicter.ts';

describe('Conflicter.createBlockingCommitTransform()', () => {
  let cwd: string;
  let configuration: ConflicterFile;
  let source: ConflicterFile;
  /** The files as they come out of the configuration transform. */
  let forwarded: string[];
  /** The configuration when the first file that is not one comes out, in the store and on the disk. */
  let seen: { store?: string; disk?: string } | undefined;

  const read = (name: string): string | undefined => {
    const filePath = path.join(cwd, name);
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : undefined;
  };

  const createFile = (name: string, contents: string, values: Partial<ConflicterFile> = {}): ConflicterFile => ({
    state: 'modified',
    path: path.join(cwd, name),
    contents: Buffer.from(contents),
    ...values,
  });

  const createAdapter = (...actions: string[]) =>
    new TestAdapter({
      mockedAnswers: {
        get action() {
          assert.ok(actions.length > 0, 'one prompt more than expected');
          return actions.shift();
        },
      },
    });

  const commit = async (
    files: ConflicterFile[],
    adapter: TestAdapter = createAdapter(),
    { yoResolveFileName, ...options }: ConflicterOptions & { yoResolveFileName?: string } = {},
  ) => {
    const conflicter = new Conflicter(adapter, { cwd, ...options });
    await pipeline(
      Readable.from(files),
      conflicter.createBlockingCommitTransform({ filter: file => file.path.endsWith('.config'), yoResolveFileName }),
      passthrough((file: ConflicterFile) => {
        const name = path.basename(file.path);
        forwarded.push(name);
        if (name.endsWith('.js')) {
          seen ??= { store: configuration.contents?.toString(), disk: read('tool.config') };
        }
      }),
      conflicter.createTransform({ yoResolveFileName }),
      createCommitTransform(),
      passthrough(),
    );
  };

  beforeEach(async () => {
    cwd = await mkdtemp(path.join(os.tmpdir(), 'conflicter-'));
    forwarded = [];
    seen = undefined;
    configuration = createFile('tool.config', 'generated\n');
    source = createFile('source.js', 'source\n');
  });

  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
  });

  it('should commit the configurations before the others go on', async () => {
    const other = createFile('other.js', 'other\n');

    await commit([source, configuration, other]);

    assert.deepStrictEqual(forwarded, ['tool.config', 'source.js', 'other.js']);
    assert.deepStrictEqual(seen, { store: 'generated\n', disk: 'generated\n' });
    assert.equal(configuration.committed, true);
    assert.equal(configuration.state, undefined);
    assert.equal(read('source.js'), 'source\n');
    assert.equal(read('other.js'), 'other\n');
  });

  it('should give the others the configuration of the disk when the user refuses the generated one', async () => {
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');

    // One prompt only: the conflicter after it doesn't ask for the configuration again.
    await commit([source, configuration], createAdapter('skip'));

    assert.deepStrictEqual(seen, { store: 'disk\n', disk: 'disk\n' });
    assert.equal(configuration.committed, undefined);
    assert.equal(read('tool.config'), 'disk\n');
    assert.equal(read('source.js'), 'source\n');
  });

  it('should overwrite the others when the user overwrites all the files at a configuration', async () => {
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');
    fs.writeFileSync(path.join(cwd, 'source.js'), 'disk\n');

    await commit([source, configuration], createAdapter('force'));

    assert.equal(read('tool.config'), 'generated\n');
    assert.equal(read('source.js'), 'source\n');
  });

  it('should delete a deleted configuration before the others go on', async () => {
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');
    configuration = createFile('tool.config', '', { state: 'deleted', contents: null, conflicter: 'force' });

    await commit([source, configuration]);

    assert.deepStrictEqual(seen, { store: undefined, disk: undefined });
    assert.equal(configuration.committed, true);
  });

  it('should forward the files that are not pending', async () => {
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');
    configuration = createFile('tool.config', 'store\n', { state: undefined });

    await commit([createFile('source.js', 'store\n', { state: undefined }), configuration]);

    assert.deepStrictEqual(forwarded, ['tool.config', 'source.js']);
    assert.equal(read('tool.config'), 'disk\n');
    assert.equal(read('source.js'), undefined);
  });

  it('should forward the others without a configuration', async () => {
    await commit([source]);

    assert.deepStrictEqual(forwarded, ['source.js']);
    assert.equal(read('source.js'), 'source\n');
  });

  it('should write nothing with dryRun', async () => {
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');

    await commit([source, configuration], createAdapter(), { dryRun: true });

    assert.deepStrictEqual(seen, { store: 'generated\n', disk: 'disk\n' });
    assert.equal(read('source.js'), undefined);
  });

  it('should forward no file when the user aborts at a configuration', async () => {
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');

    await expect(commit([source, configuration], createAdapter('abort'))).rejects.toThrow('Process aborted by user');

    assert.deepStrictEqual(forwarded, []);
    assert.equal(read('tool.config'), 'disk\n');
  });

  for (const yoResolveFileName of [undefined, '.custom-resolve']) {
    const name = yoResolveFileName ?? '.yo-resolve';

    it(`should append the files ignored at both transforms to the ${name} file`, async () => {
      fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');
      fs.writeFileSync(path.join(cwd, 'source.js'), 'disk\n');
      const yoResolve = createFile(name, 'existing skip\n', { conflicter: 'force' });

      await commit([source, yoResolve, configuration], createAdapter('ignore', 'ignore'), { yoResolveFileName });

      assert.deepStrictEqual(forwarded, ['tool.config', name, 'source.js']);
      assert.equal(read(name), 'existing skip\ntool.config keep\nsource.js keep\n');
    });

    it(`should append them to the ${name} file that is not in the store`, async () => {
      fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');
      fs.writeFileSync(path.join(cwd, 'source.js'), 'disk\n');
      fs.writeFileSync(path.join(cwd, name), 'existing skip\n');

      await commit([source, configuration], createAdapter('ignore', 'ignore'), { yoResolveFileName });

      assert.equal(read(name), 'existing skip\ntool.config keep\nsource.js keep\n');
    });
  }
});
