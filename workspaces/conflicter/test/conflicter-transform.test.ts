import assert from 'node:assert';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, exnode, expect, it } from 'expect-node';
import { passthrough, pipeline } from '@yeoman/transform';
import { TestAdapter } from '@yeoman/adapter/testing';
import { Conflicter, type ConflicterFile, createConflicterTransform } from '../src/conflicter.ts';
import { type FileTransformRecord, getFileStatePasses } from '../src/file-transform.ts';
import { forceFileTransform, forceYoFiles } from '../src/transform.ts';

const fixturesFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

describe('Transform stream', () => {
  let unmodifiedFile: ConflicterFile;
  let newFile: ConflicterFile;
  let modifiedFile: ConflicterFile;
  let newDeletedFile: ConflicterFile;
  let yoRcFile: ConflicterFile;
  let yoRcGlobalFile: ConflicterFile;
  let yoResolveFile: ConflicterFile;
  let conflicterSkippedFile: ConflicterFile;
  let conflicterIgnoreFile: ConflicterFile;

  let stream: Readable;
  let files: ConflicterFile[];

  let spyTransformPre: any;
  let spyTransformPost: any;

  beforeEach(() => {
    unmodifiedFile = { path: 'unmodifiedFile', contents: null };
    newFile = { state: 'modified', isNew: true, path: 'newFile', contents: null };
    modifiedFile = { state: 'modified', path: 'modifiedFile', contents: null };
    newDeletedFile = { state: 'deleted', isNew: true, path: 'newDeletedFile', contents: null };
    yoRcFile = { state: 'modified', path: '.yo-rc.json', contents: null };
    yoRcGlobalFile = { state: 'modified', path: '.yo-rc-global.json', contents: null };
    yoResolveFile = { state: 'modified', path: '.yo-resolve', contents: null };
    conflicterSkippedFile = {
      state: 'modified',
      path: 'conflicterSkippedFile',
      conflicter: 'skip',
      contents: null,
    };
    conflicterIgnoreFile = {
      state: 'modified',
      path: 'conflicterIgnoreFile',
      conflicter: 'ignore',
      contents: null,
    };

    files = [
      unmodifiedFile,
      newFile,
      modifiedFile,
      newDeletedFile,
      yoRcFile,
      yoRcGlobalFile,
      yoResolveFile,
      conflicterSkippedFile,
      conflicterIgnoreFile,
    ];

    spyTransformPre = exnode.fn();
    spyTransformPost = exnode.fn();

    stream = Readable.from(files);
  });

  describe('Conflicter.createTransform()', () => {
    let yoResolveFile: ConflicterFile | undefined;

    beforeEach(async () => {
      await pipeline(
        stream,
        passthrough(file => spyTransformPre(file)),
        passthrough((file: ConflicterFile) => {
          file.conflicter ||= 'force';
        }),
        createConflicterTransform(new TestAdapter()),
        passthrough(file => spyTransformPost(file)),
        passthrough((file: ConflicterFile) => {
          if (file.path.endsWith('.yo-resolve')) {
            yoResolveFile = file;
          }
        }),
      );
    });

    it('should forward every file', () => {
      expect(spyTransformPre).toHaveBeenCalledTimes(files.length);
      expect(spyTransformPost).toHaveBeenCalledTimes(files.length + 1);
    });

    it('should forward every file', () => {
      expect(spyTransformPost).toHaveBeenCalledTimes(files.length + 1);
    });

    it('should write .yo-resolve file', () => {
      expect(yoResolveFile).toBeTruthy();
      expect(yoResolveFile!.contents!.toString()).toBe('conflicterIgnoreFile skip\n');
    });

    it('should forward the files that are not pending without checking them', () => {
      for (const file of [unmodifiedFile, newDeletedFile]) {
        expect(spyTransformPost).toHaveBeenCalledWith(file);
        // The conflicter clears the status of the files it checks.
        assert.equal(file.conflicter, 'force');
      }
    });

    it('should clear the state of skipped file', () => {
      assert.equal(conflicterSkippedFile.state, undefined);
      assert.equal(conflicterSkippedFile.isNew, undefined);
      assert.equal(conflicterSkippedFile.stateCleared, 'modified');
    });
  });

  describe('Conflicter.createTransform() with the .yo-resolve file of the cwd', () => {
    const cwd = path.join(fixturesFolder, 'missing-folder');
    let forwarded: ConflicterFile[];

    const run = async (files: ConflicterFile[], yoResolveFileName?: string, record?: FileTransformRecord) => {
      forwarded = [];
      await pipeline(
        Readable.from(files),
        createConflicterTransform(new TestAdapter(), { cwd, yoResolveFileName, record }),
        passthrough((file: ConflicterFile) => {
          forwarded.push(file);
        }),
      );
    };

    it('should forward the .yo-resolve file that is not pending once, without checking it', async () => {
      const checkForCollision = exnode.spyOn(Conflicter.prototype, 'checkForCollision');
      try {
        const yoResolve: ConflicterFile = { path: path.join(cwd, '.yo-resolve'), contents: Buffer.from('existing skip\n') };

        await run([yoResolve]);

        expect(checkForCollision).not.toHaveBeenCalled();
        assert.deepStrictEqual(forwarded, [yoResolve]);
        assert.equal(yoResolve.state, undefined);
      } finally {
        checkForCollision.mockRestore();
      }
    });

    it('should forward the .yo-resolve file at the end', async () => {
      const yoResolve: ConflicterFile = { state: 'modified', path: path.join(cwd, '.yo-resolve'), conflicter: 'force', contents: null };
      const other: ConflicterFile = { state: 'modified', path: path.join(cwd, 'other'), conflicter: 'force', contents: null };

      await run([yoResolve, other]);

      assert.deepStrictEqual(forwarded, [other, yoResolve]);
      assert.equal(yoResolve.contents, null);
      assert.equal(yoResolve.state, 'modified');
    });

    it('should append the ignored files to the .yo-resolve file', async () => {
      const yoResolve: ConflicterFile = {
        state: 'modified',
        path: path.join(cwd, '.yo-resolve'),
        conflicter: 'force',
        contents: Buffer.from('existing skip\n'),
      };
      const ignored: ConflicterFile = { state: 'modified', path: path.join(cwd, 'sub', 'ignored'), conflicter: 'ignore', contents: null };

      await run([ignored, yoResolve]);

      assert.deepStrictEqual(forwarded, [ignored, yoResolve]);
      assert.equal(yoResolve.contents?.toString(), `existing skip\n${path.join('sub', 'ignored')} skip\n`);
      assert.equal(ignored.state, undefined);
    });

    it('should record the pass of the conflicter on the .yo-resolve file it appends to', async () => {
      const contents = Buffer.from('existing skip\n');
      const yoResolve: ConflicterFile = { state: 'modified', path: path.join(cwd, '.yo-resolve'), conflicter: 'force', contents };
      const ignored: ConflicterFile = { state: 'modified', path: path.join(cwd, 'ignored'), conflicter: 'ignore', contents: null };

      await run([ignored, yoResolve], undefined, { contents: true });

      assert.deepStrictEqual(getFileStatePasses(yoResolve), [{ name: 'conflicter', changed: true, contents }]);
      assert.deepStrictEqual(getFileStatePasses(ignored), []);
    });

    it('should record the pass of the conflicter without the contents', async () => {
      const yoResolve: ConflicterFile = { state: 'modified', path: path.join(cwd, '.yo-resolve'), conflicter: 'force', contents: null };
      const ignored: ConflicterFile = { state: 'modified', path: path.join(cwd, 'ignored'), conflicter: 'ignore', contents: null };

      await run([ignored, yoResolve], undefined, true);

      assert.deepStrictEqual(getFileStatePasses(yoResolve), [{ name: 'conflicter', changed: true }]);
    });

    it('should not record a pass without record', async () => {
      const yoResolve: ConflicterFile = { state: 'modified', path: path.join(cwd, '.yo-resolve'), conflicter: 'force', contents: null };
      const ignored: ConflicterFile = { state: 'modified', path: path.join(cwd, 'ignored'), conflicter: 'ignore', contents: null };

      await run([ignored, yoResolve]);

      assert.deepStrictEqual(getFileStatePasses(yoResolve), []);
    });

    it('should use the custom name of the .yo-resolve file', async () => {
      const defaultYoResolve: ConflicterFile = { state: 'modified', path: path.join(cwd, '.yo-resolve'), contents: null };
      const customYoResolve: ConflicterFile = { path: path.join(cwd, '.custom-resolve'), conflicter: 'force', contents: null };
      const ignored: ConflicterFile = { state: 'modified', path: path.join(cwd, 'ignored'), conflicter: 'ignore', contents: null };

      await run([customYoResolve, defaultYoResolve, ignored], '.custom-resolve');

      // The other files are checked concurrently, in no order, and the .yo-resolve file comes at the end.
      assert.deepStrictEqual(new Set(forwarded.slice(0, -1)), new Set([defaultYoResolve, ignored]));
      assert.equal(forwarded.at(-1), customYoResolve);
      assert.equal(customYoResolve.contents?.toString(), 'ignored skip\n');
      assert.equal(customYoResolve.state, 'modified');
      assert.equal(defaultYoResolve.contents, null);
    });
  });

  describe('forceFileTransform()', () => {
    it('should force the pending files matching the pattern', async () => {
      const matching: ConflicterFile = { state: 'modified', path: 'folder/foo.js', contents: null };
      const deleted: ConflicterFile = { state: 'deleted', path: path.join(fixturesFolder, 'conflicter', 'foo.js'), contents: null };
      const newDeleted: ConflicterFile = { state: 'deleted', path: path.join(fixturesFolder, 'missing', 'foo.js'), contents: null };
      const notPending: ConflicterFile = { path: 'not-pending/foo.js', contents: null };
      const notMatching: ConflicterFile = { state: 'modified', path: 'folder/other.js', conflicter: 'skip', contents: null };

      await pipeline(
        Readable.from([matching, deleted, newDeleted, notPending, notMatching]),
        forceFileTransform('**/foo.js'),
        passthrough(),
      );

      assert.equal(matching.conflicter, 'force');
      assert.equal(deleted.conflicter, 'force');
      assert.equal(newDeleted.conflicter, undefined);
      assert.equal(notPending.conflicter, undefined);
      assert.equal(notMatching.conflicter, 'skip');
    });
  });

  describe('forceYoFiles()', () => {
    it('should force the pending yeoman files only', async () => {
      const nestedYoRcFile: ConflicterFile = { state: 'modified', path: 'folder/sub/.yo-rc.json', contents: null };
      const notPendingYoRcFile: ConflicterFile = { path: 'not-pending/.yo-rc.json', contents: null };

      await pipeline(Readable.from([...files, nestedYoRcFile, notPendingYoRcFile]), forceYoFiles(), passthrough());

      assert.equal(yoRcFile.conflicter, 'force');
      assert.equal(yoRcGlobalFile.conflicter, 'force');
      assert.equal(yoResolveFile.conflicter, 'force');
      assert.equal(nestedYoRcFile.conflicter, 'force');
      assert.equal(notPendingYoRcFile.conflicter, undefined);
      assert.equal(modifiedFile.conflicter, undefined);
      assert.equal(newFile.conflicter, undefined);
      assert.equal(conflicterSkippedFile.conflicter, 'skip');
    });
  });
});
