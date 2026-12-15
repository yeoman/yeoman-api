import assert from 'node:assert';
import fs from 'node:fs';
import path, { dirname } from 'node:path';
import { Duplex } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { transform } from '@yeoman/transform';
import { Buffer } from 'node:buffer';
import { beforeEach, describe, exnode, expect, it } from 'expect-node';
import slash from 'slash';
import { QueuedAdapter } from '@yeoman/adapter';
import { TestAdapter, defineConfig as defineTestAdapterConfig } from '@yeoman/adapter/testing';
import { Conflicter, type ConflicterFile, type ConflicterStatus } from '../src/index.ts';

defineTestAdapterConfig({
  spyFactory: ({ returns }) => exnode.fn().mockReturnValue(returns),
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Create conflicter action answers to be returned in order.
 */
const createActions = (actions: string[]) => ({
  _action: actions,
  get action() {
    return this._action.shift();
  },
});

describe('Conflicter', () => {
  let conflicter: Conflicter;
  let testAdapter: TestAdapter;
  let customizeActions: any;
  let separator: any;

  beforeEach(() => {
    testAdapter = new TestAdapter();
    separator = exnode.fn();
    (testAdapter as any).separator = separator;

    customizeActions = exnode.fn().mockImplementation(actions => actions);
    conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { customizeActions });
  });

  describe('#checkForCollision()', () => {
    let conflictingFile: ConflicterFile;

    beforeEach(() => {
      conflictingFile = { path: __filename, contents: Buffer.from('') };
    });

    it('handles predefined status', async () => {
      const contents = fs.readFileSync(__filename, 'utf8');
      const file = await conflicter.checkForCollision({
        path: __filename,
        contents: Buffer.from(contents),
        conflicter: 'someStatus' as ConflicterStatus,
      });
      assert.equal(file.conflicter, 'someStatus');
    });

    it('identical status', async () => {
      const conflicter = new Conflicter(
        new QueuedAdapter({
          adapter: new TestAdapter({ mockedAnswers: { action: 'force' } }),
        }),
      );
      const me = fs.readFileSync(__filename, 'utf8');

      const file = await conflicter.checkForCollision({
        path: __filename,
        contents: Buffer.from(me),
        stat: {
          mode: 1,
        },
      });

      assert.strictEqual(file.conflicter, 'force');
    });

    it('handles custom actions', async () =>
      new Promise<void>((resolve, reject) => {
        const conflicter = new Conflicter(
          new QueuedAdapter({
            adapter: new TestAdapter({
              mockedAnswers: {
                action(data: { relativeFilePath: string }) {
                  try {
                    assert.ok(this === conflicter);
                    assert.strictEqual(slash(data.relativeFilePath), 'test/conflicter.test.ts');
                    resolve();
                  } catch (error) {
                    reject(error);
                  }
                },
              },
            }),
          }),
        );

        conflicter.checkForCollision(conflictingFile);
      }));

    it('identical status', async () => {
      const me = fs.readFileSync(__filename, 'utf8');

      const file = await conflicter.checkForCollision({ path: __filename, contents: Buffer.from(me) });
      assert.strictEqual(file.conflicter, 'skip');
    });

    it('create status', async () => {
      const file = await conflicter.checkForCollision({
        path: 'file-who-does-not-exist.js',
        contents: Buffer.from(''),
      });
      assert.equal(file.conflicter, 'create');
    });

    it('user choose "yes"', async () => {
      const conflicter = new Conflicter(
        new QueuedAdapter({
          adapter: new TestAdapter({ mockedAnswers: { action: 'write' } }),
        }),
      );

      const file = await conflicter.checkForCollision(conflictingFile);
      assert.equal(file.conflicter, 'force');
    });

    it('user choose "skip"', async () => {
      const conflicter = new Conflicter(
        new QueuedAdapter({
          adapter: new TestAdapter({ mockedAnswers: { action: 'skip' } }),
        }),
      );

      const file = await conflicter.checkForCollision(conflictingFile);
      assert.equal(file.conflicter, 'keep');
    });

    it('user choose "force"', async () => {
      const conflicter = new Conflicter(
        new QueuedAdapter({
          adapter: new TestAdapter({ mockedAnswers: { action: 'force' } }),
        }),
      );

      const file = await conflicter.checkForCollision(conflictingFile);
      assert.equal(file.conflicter, 'force');
    });

    it('force conflict status', async () => {
      conflicter.force = true;
      const file = await conflicter.checkForCollision(conflictingFile);
      assert.equal(file.conflicter, 'force');
    });

    describe('with bail option', () => {
      it('abort on first conflict', async () => {
        const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { bail: true });
        await expect(conflicter.checkForCollision(conflictingFile)).rejects.toThrow(/Process aborted by conflict: (.*)conflicter.test.ts/s);
      });

      it('abort on first conflict with whitespace changes', async () => {
        const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { bail: true });
        return conflicter
          .checkForCollision({
            path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
            contents: Buffer.from(`initial
                 content
      `),
          })
          .then(() => assert.fail('was not supposed to succeed'))
          .catch(error => {
            assert.equal(slash(error.message), 'Process aborted by conflict: test/fixtures/conflicter/file-conflict.txt');
          });
      });

      describe('with ignoreWhitespace option', () => {
        it('should not abort on first conflict with whitespace changes', async () => {
          const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
            ignoreWhitespace: true,
            bail: true,
          });
          const file = await conflicter.checkForCollision({
            path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
            contents: Buffer.from(`initial
                 content
      `),
          });
          assert.equal(file.conflicter, 'skip');
        });
      });

      it('abort on create new file', async () => {
        const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { bail: true });
        return conflicter
          .checkForCollision({
            path: 'file-who-does-not-exist2.js',
            contents: Buffer.from(''),
          })
          .then(() => assert.fail('was not supposed to succeed'))
          .catch(error => {
            assert.equal(error.message, 'Process aborted by conflict: file-who-does-not-exist2.js');
          });
      });
    });

    it('skip file changes with dryRun', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        force: false,
        dryRun: true,
      });
      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: Buffer.from(`initial
                 content
      `),
      });
      assert.equal(file.conflicter, 'skip');
      assert.equal(file.changesDetected, true);
    });

    it('skip new file with dryRun', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        force: false,
        dryRun: true,
      });
      const file = await conflicter.checkForCollision({ path: 'file-who-does-not-exist2.js', contents: Buffer.from('') });
      assert.equal(file.conflicter, 'skip');
    });

    it('skip deleted file with dryRun', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        force: false,
        dryRun: true,
      });
      const file = await conflicter.checkForCollision({ path: path.join(__dirname, 'fixtures/conflicter/foo.js'), contents: null });
      assert.equal(file.conflicter, 'skip');
    });

    it('skip whitespace changes with dryRun', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        force: false,
        dryRun: true,
        ignoreWhitespace: true,
      });
      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: Buffer.from(`initial
                 content
      `),
      });
      assert.equal(file.conflicter, 'skip');
    });

    it('does not give a conflict with ignoreWhitespace', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        force: false,
        ignoreWhitespace: true,
      });

      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: Buffer.from(`initial
           content
`),
      });
      assert.equal(file.conflicter, 'skip');
    });

    it('skip rewrite with ignoreWhitespace', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        force: false,
        ignoreWhitespace: true,
      });

      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: Buffer.from(`initial
           content
`),
      });
      assert.equal(file.conflicter, 'skip');
    });

    it('does give a conflict without ignoreWhitespace', async () => {
      const conflicter = new Conflicter(
        new QueuedAdapter({
          adapter: new TestAdapter({ mockedAnswers: { action: 'skip' } }),
        }),
      );

      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: Buffer.from(`initial
           content
`),
      });
      assert.equal(file.conflicter, 'keep');
    });

    it('does not give a conflict on same binary files', async () => {
      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/yeoman-logo.png'),
        contents: fs.readFileSync(path.join(__dirname, 'fixtures/conflicter/yeoman-logo.png')),
      });
      assert.equal(file.conflicter, 'skip');
    });

    it('does not provide a diff option for directory', async () => {
      const queuedAdapter = new QueuedAdapter({
        adapter: new TestAdapter({ mockedAnswers: { action: 'write' } }),
      });
      const conflicter = new Conflicter(queuedAdapter);
      const spy = exnode.spyOn(queuedAdapter.actualAdapter, 'prompt');
      await conflicter.checkForCollision({ path: __dirname, contents: null });
      await queuedAdapter.onIdle();
      const choices = (spy.mock.lastCall?.[0] as any[]) ?? [];
      assert.equal(choices.filter((choice: any) => choice.value === 'diff').length, 0);
    });

    it('displays default diff for text files', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['diff', 'write']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/foo.js'),
        contents: fs.readFileSync(path.join(__dirname, 'fixtures/conflicter/foo-template.js')),
      });
      expect(testAdapter.log.colored).toHaveBeenCalled();
    });

    it('shows old content for deleted text files', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['diff', 'write']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));
      await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/foo.js'),
        contents: null,
      });
      expect(testAdapter.log.colored).toHaveBeenCalled();
    });

    it('displays custom diff for binary files', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['diff', 'write']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/yeoman-logo.png'),
        contents: fs.readFileSync(path.join(__dirname, 'fixtures/conflicter/testFile.tar.gz')),
      });
      expect(testAdapter.log.writeln).toHaveBeenCalledWith(expect.stringMatching(/Existing.*Replacement.*Diff/));
    });

    it('displays custom diff for deleted binary files', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['diff', 'write']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/yeoman-logo.png'),
        contents: null,
      });

      expect(testAdapter.log.writeln).toHaveBeenCalledWith(expect.stringMatching(/Existing.*Replacement.*Diff/));
    });

    it('prints diff if diff status is provided', async () => {
      const printDiffSpy = exnode.spyOn(conflicter as any, '_printDiff');
      await pipeline(
        Duplex.from([
          {
            path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
            state: 'modified',
            conflicter: 'diff' as ConflicterStatus,
            contents: Buffer.from(`initial
           content
    `),
          },
        ]),
        conflicter.createTransform(),
        transform(() => {}),
      );
      assert.ok(printDiffSpy.mock.calls.length === 1);
    });

    it('prints the binary diff of a deleted binary file with diff status', async () => {
      const file: ConflicterFile = {
        path: path.join(__dirname, 'fixtures/conflicter/yeoman-logo.png'),
        conflicter: 'diff',
        state: 'deleted',
        contents: null,
      };

      await pipeline(
        Duplex.from([file]),
        conflicter.createTransform(),
        transform(() => {}),
      );

      expect(testAdapter.log.writeln).toHaveBeenCalledTimes(1);
      expect(testAdapter.log.writeln).toHaveBeenCalledWith(expect.stringMatching(/Existing.*Replacement.*Diff/));
      expect(testAdapter.log.writeln).toHaveBeenCalledWith(expect.stringMatching(/12\.9 kB.*0 B.*-12\.9 kB/));
      expect(testAdapter.log.colored).not.toHaveBeenCalled();
      assert.equal(file.state, undefined);
    });

    it('does not print the diff of a missing file or of a directory with diff status', async () => {
      const printDiffSpy = exnode.spyOn(conflicter as any, '_printDiff');
      const missingFile: ConflicterFile = {
        path: path.join(__dirname, 'fixtures/conflicter/file-who-does-not-exist.txt'),
        conflicter: 'diff',
        state: 'modified',
        contents: Buffer.from('content'),
      };
      const directory: ConflicterFile = { path: path.join(__dirname, 'fixtures'), conflicter: 'diff', state: 'modified', contents: null };
      const forwarded: ConflicterFile[] = [];

      await pipeline(
        Duplex.from([missingFile, directory]),
        conflicter.createTransform(),
        transform((file: ConflicterFile) => {
          forwarded.push(file);
        }),
      );

      expect(printDiffSpy).not.toHaveBeenCalled();
      // The conflicter checks the files concurrently, forwarding them in no order.
      assert.deepStrictEqual(new Set(forwarded), new Set([missingFile, directory]));
      assert.equal(missingFile.state, undefined);
      assert.equal(directory.state, undefined);
    });

    it('skips a file when the custom action gives no status', async () => {
      const testAdapter = new TestAdapter({ mockedAnswers: { action() {} } });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));
      const file: ConflicterFile = { ...conflictingFile, state: 'modified' };
      const forwarded: ConflicterFile[] = [];

      await pipeline(
        Duplex.from([file]),
        conflicter.createTransform(),
        transform((file: ConflicterFile) => {
          forwarded.push(file);
        }),
      );

      assert.deepStrictEqual(forwarded, [file]);
      assert.equal(file.state, undefined);
      assert.ok(!('conflicter' in file));
      expect(testAdapter.log.info).toHaveBeenCalledWith('Unknown conflicter action: undefined');
      expect(testAdapter.log.skip).toHaveBeenCalledWith(path.join('test', 'conflicter.test.ts'));
    });

    it('should call customizeActions', async () => {
      await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/foo.js'),
        contents: fs.readFileSync(path.join(__dirname, 'fixtures/conflicter/foo-template.js')),
      });

      expect(customizeActions).toHaveBeenCalled();
      expect(customizeActions).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ separator }));
    });

    it('displays the replacement as bigger in the diff of binary files', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['diff', 'write']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/testFile.tar.gz'),
        contents: fs.readFileSync(path.join(__dirname, 'fixtures/conflicter/yeoman-logo.png')),
      });

      expect(testAdapter.log.writeln).toHaveBeenCalledWith(expect.stringMatching(/127 B.*12\.9 kB.*\+12\.8 kB/));
    });

    it('displays unchanged, added and removed lines in the diff', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['diff', 'skip']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: Buffer.from('initial content\nmore content\n'),
      });

      assert.equal(file.conflicter, 'keep');
      expect(testAdapter.log.colored).toHaveBeenCalledTimes(1);
      expect(testAdapter.log.colored).toHaveBeenCalledWith([
        { message: '\n' },
        { message: 'removed', color: 'removed' },
        { message: '' },
        { message: 'added', color: 'added' },
        { message: '\n\n' },
        { message: ' initial content\n' },
        { message: '+more content', color: 'added' },
        { message: '\n' },
        { message: '\n\n' },
      ]);
    });

    it('displays the file mode changes in the diff', async () => {
      const filePath = path.join(__dirname, 'fixtures/conflicter/file-conflict.txt');
      const diskMode = fs.statSync(filePath).mode;
      const newMode = diskMode === 0o10_0777 ? 0o10_0644 : 0o10_0777;
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['diff', 'skip']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const file = await conflicter.checkForCollision({
        path: filePath,
        contents: Buffer.from('new content\n'),
        stat: { mode: newMode },
      });

      const expectedModes = [Number.parseInt(diskMode.toString(8), 10), Number.parseInt(newMode.toString(8), 10)];
      assert.deepStrictEqual(file.fileModeChanges, expectedModes);
      expect(testAdapter.log.colored).toHaveBeenCalledTimes(2);
      expect(testAdapter.log.colored).toHaveBeenNthCalledWith(1, [
        { message: `\nold mode ${expectedModes[0]}`, color: 'removed' },
        { message: `\nnew mode ${expectedModes[1]}`, color: 'added' },
        { message: '\n' },
      ]);
      expect(testAdapter.log.colored).toHaveBeenNthCalledWith(
        2,
        expect.arrayContaining([
          { message: '-initial content', color: 'removed' },
          { message: '+new content', color: 'added' },
        ]),
      );
    });

    it('gives a conflict on same binary files with a different mode', async () => {
      const filePath = path.join(__dirname, 'fixtures/conflicter/yeoman-logo.png');
      const diskMode = fs.statSync(filePath).mode;
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { bail: true });

      await expect(
        conflicter.checkForCollision({
          path: filePath,
          contents: fs.readFileSync(filePath),
          stat: { mode: diskMode === 0o10_0777 ? 0o10_0644 : 0o10_0777 },
        }),
      ).rejects.toThrow(/Process aborted by conflict: (.*)yeoman-logo.png/s);
      expect(testAdapter.log.writeln).toHaveBeenCalledWith('Aborting ...');
    });

    it('does not give a conflict on the same mode', async () => {
      const filePath = path.join(__dirname, 'fixtures/conflicter/file-conflict.txt');
      const file = await conflicter.checkForCollision({
        path: filePath,
        contents: fs.readFileSync(filePath),
        stat: { mode: fs.statSync(filePath).mode },
      });

      assert.equal(file.conflicter, 'skip');
      assert.equal(file.fileModeChanges, undefined);
    });

    it('does not give a conflict on an empty file kept empty', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { regenerate: true });
      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/empty.txt'),
        contents: Buffer.from(''),
      });

      assert.equal(file.conflicter, 'identical');
      assert.equal(file.changesDetected, undefined);
    });

    it('gives a conflict on an empty file receiving content', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { dryRun: true });
      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/empty.txt'),
        contents: Buffer.from('content\n'),
      });

      assert.equal(file.conflicter, 'skip');
      assert.equal(file.changesDetected, true);
      assert.deepStrictEqual(
        file.conflicterChanges?.map(({ added, removed, value }) => ({ added, removed, value })),
        [{ added: true, removed: false, value: 'content\n' }],
      );
    });

    it('passes diffOptions to the diff', async () => {
      const filePath = path.join(__dirname, 'fixtures/conflicter/file-conflict.txt');
      const contents = Buffer.from('INITIAL CONTENT\n');

      const defaultFile = await new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { dryRun: true }).checkForCollision({
        path: filePath,
        contents,
      });
      assert.equal(defaultFile.changesDetected, true);

      const ignoreCaseFile = await new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        dryRun: true,
        ignoreWhitespace: true,
        diffOptions: { ignoreCase: true },
      }).checkForCollision({ path: filePath, contents });
      assert.equal(ignoreCaseFile.changesDetected, undefined);
    });

    for (const ignoreWhitespace of [false, true]) {
      it(`detects a conflict when diffOptions makes the diff give no result (ignoreWhitespace: ${ignoreWhitespace})`, async () => {
        const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
          dryRun: true,
          ignoreWhitespace,
          // An abortable option is not accepted by the types, the diff returns undefined with it.
          diffOptions: { maxEditLength: 1 } as any,
        });
        const file = await conflicter.checkForCollision({
          path: path.join(__dirname, 'fixtures/conflicter/foo.js'),
          contents: Buffer.from('one\ntwo\nthree\nfour\n'),
        });

        assert.equal(file.changesDetected, true);
        assert.equal(file.conflicter, 'skip');
        assert.equal(file.conflicterChanges, undefined);
      });
    }

    it('keeps an identical file as identical with a diffOptions that can make the diff give no result', async () => {
      const filePath = path.join(__dirname, 'fixtures/conflicter/foo.js');
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        regenerate: true,
        diffOptions: { maxEditLength: 1 } as any,
      });
      const file = await conflicter.checkForCollision({ path: filePath, contents: fs.readFileSync(filePath) });

      assert.equal(file.conflicter, 'identical');
      assert.equal(file.changesDetected, undefined);
    });

    it('uses cwd for the relative path', async () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), {
        cwd: path.join(__dirname, 'fixtures'),
        bail: true,
      });

      await expect(
        conflicter.checkForCollision({
          path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
          contents: Buffer.from('new content\n'),
        }),
      ).rejects.toMatchObject({
        message: `Process aborted by conflict: ${path.join('conflicter', 'file-conflict.txt')}`,
        file: { relativePath: path.join('conflicter', 'file-conflict.txt'), conflicter: 'conflict' },
      });
    });

    it('bail disables the force option', () => {
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { bail: true, force: true });
      assert.equal(conflicter.force, false);
      assert.equal(new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { force: true }).force, true);
    });

    it('user choose "abort"', async () => {
      const testAdapter = new TestAdapter({ mockedAnswers: { action: 'abort' } });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      await expect(conflicter.checkForCollision(conflictingFile)).rejects.toThrow('Process aborted by user');
      expect(testAdapter.log.writeln).toHaveBeenCalledWith('Aborting ...');
    });

    it('aborts when the diff is asked too many times', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['diff', 'diff', 'diff', 'diff', 'write']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      await expect(conflicter.checkForCollision(conflictingFile)).rejects.toThrow(/^Recursive error Overwrite (.*)conflicter.test.ts\?$/s);
      expect(testAdapter.log.colored).toHaveBeenCalledTimes(4);
      assert.equal(testAdapter.calls.length, 4);
    });

    it('overwrites the files already waiting once the user choose "force"', async () => {
      const testAdapter = new TestAdapter({ mockedAnswers: { action: 'force' } });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const [first, second] = await Promise.all([
        conflicter.checkForCollision(conflictingFile),
        conflicter.checkForCollision({ path: path.join(__dirname, 'fixtures/conflicter/foo.js'), contents: Buffer.from('') }),
      ]);

      assert.equal(first.conflicter, 'force');
      assert.equal(second.conflicter, 'force');
      assert.equal(conflicter.force, true);
      assert.equal(testAdapter.calls.length, 1);
      expect(testAdapter.log.force).toHaveBeenCalledTimes(2);
    });

    it('user choose "reload" and the file is still conflicting', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['reload', 'skip']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const file = await conflicter.checkForCollision(conflictingFile);
      assert.equal(file.conflicter, 'keep');
      assert.equal(testAdapter.calls.length, 2);
    });

    it('user choose "reload" and the file is not conflicting anymore', async () => {
      const filePath = path.join(__dirname, 'fixtures/conflicter/file-conflict.txt');
      const testAdapter = new TestAdapter({
        mockedAnswers: {
          action({ file }: { file: ConflicterFile }) {
            // Same as the file changed at the disk to the new content.
            file.contents = fs.readFileSync(filePath);
            return 'reload';
          },
        },
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }), { regenerate: true });

      const file = await conflicter.checkForCollision({ path: filePath, contents: Buffer.from('new content\n') });
      assert.equal(file.conflicter, 'identical');
      assert.equal(testAdapter.calls.length, 1);
      expect(testAdapter.log.identical).toHaveBeenCalledTimes(1);
    });

    it('user choose "edit" and writes the content of the disk', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: { action: 'edit', content: 'initial content\n' },
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: Buffer.from('new content\n'),
      });

      assert.equal(file.conflicter, 'keep');
      assert.equal(file.contents?.toString(), 'initial content\n');
      assert.equal(testAdapter.calls.length, 2);
      expect(testAdapter.calls[1].question).toMatchObject({
        name: 'content',
        type: 'editor',
        default: 'new content\n',
        postfix: '.txt',
        message: `Edit ${path.join('test', 'fixtures', 'conflicter', 'file-conflict.txt')}`,
      });
    });

    it('user choose "edit" and the edited content is still conflicting', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: Object.assign(createActions(['edit', 'write']), { content: 'edited content\n' }),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: Buffer.from('new content\n'),
      });

      assert.equal(file.conflicter, 'force');
      assert.equal(file.contents?.toString(), 'edited content\n');
      assert.equal(testAdapter.calls.length, 3);
    });

    it('user choose "edit" on a deleted file and gives no content', async () => {
      const testAdapter = new TestAdapter({
        mockedAnswers: createActions(['edit', 'skip']),
      });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const file = await conflicter.checkForCollision({
        path: path.join(__dirname, 'fixtures/conflicter/file-conflict.txt'),
        contents: null,
      });

      assert.equal(file.conflicter, 'keep');
      assert.equal(file.contents?.toString(), '');
      assert.equal(testAdapter.calls.length, 3);
    });

    it('logs an unknown action', async () => {
      const testAdapter = new TestAdapter({ mockedAnswers: { action: 'unknown' } });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const file = await conflicter.checkForCollision(conflictingFile);
      assert.equal(file.conflicter, 'unknown');
      expect(testAdapter.log.info).toHaveBeenCalledWith('Unknown conflicter action: unknown');
    });

    it('gives keep when a custom action gives no status', async () => {
      const testAdapter = new TestAdapter({ mockedAnswers: { action() {} } });
      const conflicter = new Conflicter(new QueuedAdapter({ adapter: testAdapter }));

      const file = await conflicter.checkForCollision(conflictingFile);
      assert.equal(file.conflicter, 'keep');
    });

    it('logs an unknown action through the adapter given by the queue', async () => {
      const testAdapter = new TestAdapter({ mockedAnswers: { action: 'unknown' } });
      const queueAdapter = new TestAdapter();
      const adapter = {
        log: queueAdapter.log,
        queue: (callback: (adapter: TestAdapter) => unknown) => callback(testAdapter),
      };
      const conflicter = new Conflicter(adapter as any);

      await conflicter.checkForCollision(conflictingFile);
      expect(testAdapter.log.info).toHaveBeenCalledWith('Unknown conflicter action: unknown');
      expect(queueAdapter.log.info).not.toHaveBeenCalled();
    });

    it('asks using an adapter without queue', async () => {
      const testAdapter = new TestAdapter({ mockedAnswers: { action: 'write' } });
      const adapter = { log: testAdapter.log, prompt: testAdapter.prompt.bind(testAdapter) };
      const conflicter = new Conflicter(adapter as any);

      const file = await conflicter.checkForCollision(conflictingFile);
      assert.equal(file.conflicter, 'force');
      assert.equal(testAdapter.calls.length, 1);
      expect(testAdapter.log.conflict).toHaveBeenCalledWith(path.join('test', 'conflicter.test.ts'));
      expect(testAdapter.log.force).toHaveBeenCalledWith(path.join('test', 'conflicter.test.ts'));
    });

    it('throws when the queue of the adapter does not return the file', async () => {
      const queue = exnode.fn(async () => {});
      const conflicter = new Conflicter({ log: testAdapter.log, queue } as any);

      await expect(conflicter.checkForCollision(conflictingFile)).rejects.toThrow('A conflicter file was not returned');
      expect(queue).toHaveBeenCalledTimes(1);
    });
  });
});
