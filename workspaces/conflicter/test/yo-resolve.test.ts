import assert from 'node:assert';
import path, { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { describe, it } from 'expect-node';
import { Minimatch } from 'minimatch';
import slash from 'slash';
import { passthrough, pipeline } from '@yeoman/transform';
import { type ConflicterFile } from '../src/conflicter.ts';
import { YoResolve, createYoResolveTransform } from '../src/yo-resolve.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('YoResolve', () => {
  describe('YoResolve.getStatusForFile()', () => {
    const yoResolveRoot = path.join(__dirname, 'fixtures', 'yo-resolve');
    const yoResolveSub = path.join(yoResolveRoot, 'sub');
    const rootToSkipFile = path.join(yoResolveRoot, 'root-to-skip');
    const subToSkipFile = path.join(yoResolveSub, 'sub-to-skip');
    const sub2ToForceFile = path.join(yoResolveSub, 'sub2-to-force');
    const noResolveFile = path.join(yoResolveSub, 'no-resolve');
    const matchToSkipFile = path.join(yoResolveSub, 'match-to-skip');

    it('should return correct status for root-to-skip', async () => {
      assert.strictEqual(await new YoResolve().getStatusForFile(rootToSkipFile), 'skip');
    });

    it('should return correct status for sub-to-skip', async () => {
      assert.strictEqual(await new YoResolve().getStatusForFile(subToSkipFile), 'skip');
    });

    it('should return correct status for sub2-to-force', async () => {
      assert.strictEqual(await new YoResolve().getStatusForFile(sub2ToForceFile), 'force');
    });

    it('should return correct status for no-resolve', async () => {
      assert.strictEqual(await new YoResolve().getStatusForFile(noResolveFile), undefined);
    });

    it('should return correct status for match-to-skip', async () => {
      assert.strictEqual(await new YoResolve().getStatusForFile(matchToSkipFile), 'skip');
    });

    it('should read the .yo-resolve file of a folder only once', async () => {
      const yoResolve = new YoResolve();
      assert.strictEqual(await yoResolve.getStatusForFile(noResolveFile), undefined);
      assert.ok(yoResolve.groupedYoResolve.has(slash(yoResolveSub)));
      assert.ok(yoResolve.groupedYoResolve.has(slash(yoResolveRoot)));

      yoResolve.groupedYoResolve.set(slash(yoResolveSub), new Map([[new Minimatch(`${slash(yoResolveSub)}/no-resolve`), 'force']]));

      assert.strictEqual(await yoResolve.getStatusForFile(noResolveFile), 'force');
      assert.strictEqual(await yoResolve.getStatusForFile(matchToSkipFile), 'skip');
    });

    it('should not read the .yo-resolve file of a folder registered as null', async () => {
      const yoResolve = new YoResolve();
      yoResolve.groupedYoResolve.set(slash(yoResolveSub), null as any);

      assert.strictEqual(await yoResolve.getStatusForFile(subToSkipFile), undefined);
      assert.strictEqual(await yoResolve.getStatusForFile(matchToSkipFile), 'skip');
      assert.strictEqual(yoResolve.groupedYoResolve.get(slash(yoResolveSub)), null);
    });

    it('should use the custom file name, with comments and negated patterns', async () => {
      const yoResolve = new YoResolve({ yoResolveFileName: '.yo-resolve-custom' });
      assert.strictEqual(yoResolve.yoResolveFileName, '.yo-resolve-custom');

      assert.strictEqual(await yoResolve.getStatusForFile(path.join(yoResolveRoot, 'custom-to-skip')), 'force');
      assert.strictEqual(await yoResolve.getStatusForFile(path.join(yoResolveRoot, 'keep-to-skip')), undefined);
      assert.strictEqual(await yoResolve.getStatusForFile(rootToSkipFile), 'force');
      assert.strictEqual(await new YoResolve().getStatusForFile(path.join(yoResolveRoot, 'custom-to-skip')), undefined);
    });

    it('should ignore a folder with the name of the .yo-resolve file', async () => {
      const yoResolve = new YoResolve({ yoResolveFileName: 'sub' });
      assert.strictEqual(yoResolve.yoResolveFileName, 'sub');
      assert.strictEqual(await yoResolve.getStatusForFile(rootToSkipFile), undefined);
      assert.strictEqual(yoResolve.groupedYoResolve.get(slash(yoResolveRoot)), null);
    });

    it('should look for the .yo-resolve file of each folder of the file once, from its folder', async () => {
      const yoResolve = new YoResolve();
      assert.strictEqual(await yoResolve.getStatusForFile(noResolveFile), undefined);
      assert.ok(!yoResolve.groupedYoResolve.has(slash(noResolveFile)));
      assert.strictEqual(yoResolve.groupedYoResolve.get(slash(path.join(__dirname, 'fixtures'))), null);
    });
  });

  describe('createTransform()', () => {
    const yoResolveRoot = path.join(__dirname, 'fixtures', 'yo-resolve');

    const createFiles = (): Record<string, ConflicterFile> => ({
      toSkip: { state: 'modified', path: path.join(yoResolveRoot, 'root-to-skip'), contents: null },
      toForce: { state: 'modified', path: path.join(yoResolveRoot, 'sub', 'sub2-to-force'), contents: null },
      noResolve: { state: 'modified', path: path.join(yoResolveRoot, 'sub', 'no-resolve'), contents: null },
      withStatus: { state: 'modified', path: path.join(yoResolveRoot, 'sub', 'sub-to-skip'), conflicter: 'force', contents: null },
      notPending: { path: path.join(yoResolveRoot, 'sub', 'sub-to-skip'), contents: null },
    });

    it('should set the status of the pending files without status', async () => {
      const files = createFiles();
      await pipeline(Readable.from(Object.values(files)), new YoResolve().createTransform(), passthrough());

      assert.strictEqual(files.toSkip.conflicter, 'skip');
      assert.strictEqual(files.toForce.conflicter, 'force');
      assert.strictEqual(files.noResolve.conflicter, undefined);
      assert.strictEqual(files.withStatus.conflicter, 'force');
      assert.strictEqual(files.notPending.conflicter, undefined);
    });

    it('createYoResolveTransform() should set the status of the pending files without status', async () => {
      const files = createFiles();
      await pipeline(Readable.from(Object.values(files)), createYoResolveTransform(), passthrough());

      assert.strictEqual(files.toSkip.conflicter, 'skip');
      assert.strictEqual(files.toForce.conflicter, 'force');
      assert.strictEqual(files.noResolve.conflicter, undefined);
      assert.strictEqual(files.withStatus.conflicter, 'force');
      assert.strictEqual(files.notPending.conflicter, undefined);
    });

    it('createYoResolveTransform() should pass the options', async () => {
      const files = createFiles();
      await pipeline(
        Readable.from(Object.values(files)),
        createYoResolveTransform({ yoResolveFileName: '.yo-resolve-custom' }),
        passthrough(),
      );

      assert.strictEqual(files.toSkip.conflicter, 'force');
      assert.strictEqual(files.noResolve.conflicter, 'force');
      assert.strictEqual(files.withStatus.conflicter, 'force');
      assert.strictEqual(files.notPending.conflicter, undefined);
    });
  });
});
