import assert from 'node:assert';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'expect-node';
import { passthrough, pipeline } from '@yeoman/transform';
import { type FileTransform } from 'mem-fs';
import { TestAdapter } from '@yeoman/adapter/testing';
import { createCommitTransform, createFileTransform } from '../src/commit.ts';
import { Conflicter, type ConflicterFile, type ConflicterOptions } from '../src/conflicter.ts';
import { type CommitFile } from '../src/state.ts';
import { recordFileState } from '../src/file-transform.ts';
import { createYoResolveTransform } from '../src/yo-resolve.ts';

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

  it('should write nothing with the commit option, as the commit of the others', async () => {
    const conflicter = new Conflicter(createAdapter(), { cwd });
    await pipeline(
      Readable.from([source, configuration]),
      conflicter.createBlockingCommitTransform({ filter: file => file === configuration, commit: { write: false } }),
      conflicter.createTransform(),
      createCommitTransform({ write: false }),
      passthrough(),
    );

    assert.deepStrictEqual(fs.readdirSync(cwd), []);
    assert.equal(configuration.committed, true);
    assert.equal(source.committed, true);
  });

  it('should give the filter the file of the store, with its type', async () => {
    type MarkedFile = ConflicterFile & { editorMetadata?: { configuration?: boolean } };
    const marked: MarkedFile = { ...createFile('marked', 'marked\n'), editorMetadata: { configuration: true } };
    const files: string[] = [];

    await pipeline(
      Readable.from([source, marked]),
      new Conflicter(createAdapter(), { cwd }).createBlockingCommitTransform<MarkedFile>({
        filter: file => Boolean(file.editorMetadata?.configuration),
      }),
      passthrough((file: MarkedFile) => {
        files.push(path.basename(file.path));
      }),
    );

    assert.deepStrictEqual(files, ['marked', 'source.js']);
    assert.equal(marked.committed, true);
    assert.equal(source.state, 'modified');
  });

  it('should run the transforms on the files of the filter only, before the conflicter', async () => {
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'generated\nstream\nfunction\n');
    const yoResolve = createFile('.yo-resolve', '');
    const transformed: string[] = [];
    const append = (file: ConflicterFile, text: string) => {
      transformed.push(`${text} ${path.basename(file.path)}`);
      file.contents = Buffer.from(`${file.contents?.toString()}${text}\n`);
    };

    await pipeline(
      Readable.from([source, configuration, yoResolve]),
      // No prompt: the configuration is identical to the one of the disk once transformed.
      new Conflicter(createAdapter(), { cwd }).createBlockingCommitTransform<ConflicterFile>({
        filter: file => file === configuration,
        transforms: [
          createFileTransform<ConflicterFile>('stream', file => {
            append(file, 'stream');
          }),
          async function* (files: AsyncIterable<ConflicterFile>) {
            for await (const file of files) {
              append(file, 'function');
              yield file;
            }
          } as unknown as FileTransform<ConflicterFile>,
        ],
      }),
      passthrough(),
    );

    assert.deepStrictEqual(
      new Set(transformed),
      new Set(['stream tool.config', 'stream .yo-resolve', 'function tool.config', 'function .yo-resolve']),
    );
    assert.equal(configuration.state, undefined);
    assert.equal(source.contents?.toString(), 'source\n');
    assert.equal(source.state, 'modified');
  });

  it('should forward no file when a transform fails', async () => {
    const conflicter = new Conflicter(createAdapter(), { cwd });
    const files: ConflicterFile[] = [];
    const fail = createFileTransform<CommitFile>('fail', () => {
      throw new Error('cannot format');
    });

    await expect(
      pipeline(
        Readable.from([source, configuration]),
        conflicter.createBlockingCommitTransform({ filter: file => file === configuration, transforms: [fail] }),
        passthrough((file: ConflicterFile) => {
          files.push(file);
        }),
      ),
    ).rejects.toThrow('cannot format');

    assert.deepStrictEqual(files, []);
    assert.equal(read('tool.config'), undefined);
  });

  it('should commit in steps when chained', async () => {
    const attributes = createFile('.gitattributes', 'attributes\n');
    for (const name of ['.gitattributes', 'tool.config']) {
      fs.writeFileSync(path.join(cwd, name), 'disk\n');
    }

    const format = (readFrom: ConflicterFile, formatted: ConflicterFile) =>
      createFileTransform(
        'format',
        file => {
          file.contents = Buffer.from(`${file.contents?.toString()}by ${readFrom.contents?.toString()}`);
        },
        { filter: file => file === formatted },
      );
    const conflicter = new Conflicter(createAdapter('ignore', 'write'), { cwd });
    // The transforms are streams, typed as the functions mem-fs also takes.
    await pipeline([
      Readable.from([source, configuration, attributes]),
      conflicter.createBlockingCommitTransform({ filter: file => file === attributes }),
      format(attributes, configuration),
      conflicter.createBlockingCommitTransform({ filter: file => file === configuration }),
      format(configuration, source),
      conflicter.createTransform(),
      createCommitTransform(),
      passthrough(),
    ] as any[]);

    assert.equal(read('.gitattributes'), 'disk\n');
    assert.equal(read('tool.config'), 'generated\nby disk\n');
    assert.equal(read('source.js'), 'source\nby generated\nby disk\n');
    assert.match(read('.yo-resolve') ?? '', /^\.gitattributes \w+\n$/);
  });

  it('should keep the disk contents of a configuration the .yo-resolve file refuses', async () => {
    fs.writeFileSync(path.join(cwd, '.yo-resolve'), 'tool.config skip\n');
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');

    const blockingCommit = new Conflicter(createAdapter(), { cwd }).createBlockingCommitTransform({
      filter: file => file.path.endsWith('.config'),
    });
    await pipeline(Readable.from([source, configuration]), createYoResolveTransform(), blockingCommit, passthrough());

    assert.equal(configuration.contents?.toString(), 'disk\n');
    assert.equal(configuration.state, undefined);
    assert.equal(read('tool.config'), 'disk\n');
  });

  it('should keep one history entry of a configuration after the commit of the others', async () => {
    fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');
    recordFileState(configuration, { name: 'format', changed: true });
    await commit([source, configuration], createAdapter('write'), { record: true });
    assert.deepStrictEqual(configuration.conflicterHistory, [
      { state: 'modified', committed: true, passes: [{ name: 'format', changed: true }] },
    ]);

    configuration = createFile('tool.config', 'generated again\n');
    await commit([configuration], createAdapter('skip'), { record: true });
    assert.deepStrictEqual(configuration.conflicterHistory, [
      { state: 'modified', committed: false, passes: [{ name: 'conflicter', changed: true }] },
    ]);
  });

  for (const yoResolveFileName of [undefined, '.custom-resolve']) {
    const name = yoResolveFileName ?? '.yo-resolve';

    it(`should append the files ignored at both transforms to the ${name} file`, async () => {
      fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');
      fs.writeFileSync(path.join(cwd, 'source.js'), 'disk\n');
      const yoResolve = createFile(name, 'existing skip\n', { conflicter: 'force' });

      await commit([source, yoResolve, configuration], createAdapter('ignore', 'ignore'), { yoResolveFileName });

      assert.deepStrictEqual(forwarded, ['tool.config', name, 'source.js']);
      assert.match(read(name) ?? '', /^existing skip\ntool\.config \w+\nsource\.js \w+\n$/);
    });

    it(`should append them to the ${name} file that is not in the store`, async () => {
      fs.writeFileSync(path.join(cwd, 'tool.config'), 'disk\n');
      fs.writeFileSync(path.join(cwd, 'source.js'), 'disk\n');
      fs.writeFileSync(path.join(cwd, name), 'existing skip\n');

      await commit([source, configuration], createAdapter('ignore', 'ignore'), { yoResolveFileName });

      assert.match(read(name) ?? '', /^existing skip\ntool\.config \w+\nsource\.js \w+\n$/);
    });
  }
});
