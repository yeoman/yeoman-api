import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'expect-node';
import { passthrough, pipeline } from '@yeoman/transform';
import { commitFile, createCommitTransform } from '../src/commit-file.ts';
import { type CommitFile, setConflicterState } from '../src/state.ts';

/** Windows keeps only the read-only bit of a mode: a file is `0o666` or `0o444` there. */
const expectedMode = (mode: number): number => (process.platform === 'win32' ? 0o666 : mode);

describe('commit', () => {
  let root: string;

  const modifiedFile = (name: string, contents = 'content'): CommitFile =>
    ({ path: path.join(root, name), contents: Buffer.from(contents), state: 'modified' }) as CommitFile;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'conflicter-commit-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('commitFile()', () => {
    it('writes a modified file, creating its folder, and marks it committed', async () => {
      const file = modifiedFile('folder/sub/file.txt');

      await commitFile(file);

      expect(fs.readFileSync(file.path, 'utf8')).toBe('content');
      expect(file.state).toBeUndefined();
      expect(file.stateCleared).toBe('modified');
      expect(file.committed).toBe(true);
    });

    it('moves the conflicter state of a written file to its state history, as a commit', async () => {
      const file = modifiedFile('file.txt');
      setConflicterState(file, { tool: { status: 'force' } });

      await commitFile(file);

      expect(file.conflicterState).toBeUndefined();
      expect(file.conflicterHistory).toEqual([{ records: { tool: { status: 'force' } }, state: 'modified', committed: true }]);
    });

    it('writes a new file with its mode', async () => {
      const file = modifiedFile('script.sh');
      file.stat = { mode: 0o700 } as fs.Stats;

      await commitFile(file);

      expect(fs.statSync(file.path).mode & 0o777).toBe(expectedMode(0o700));
    });

    it('applies the mode to a file that exists with another one', async () => {
      const file = modifiedFile('script.sh');
      fs.writeFileSync(file.path, 'old', { mode: 0o600 });
      file.stat = { mode: 0o700 } as fs.Stats;

      await commitFile(file);

      expect(fs.readFileSync(file.path, 'utf8')).toBe('content');
      expect(fs.statSync(file.path).mode & 0o777).toBe(expectedMode(0o700));
    });

    it('refuses a modified file without contents, leaving it pending', async () => {
      const file = modifiedFile('file.txt');
      file.contents = null;

      await expect(commitFile(file)).rejects.toThrow(`${file.path} cannot write an empty file`);
      expect(file.state).toBe('modified');
      expect(file.committed).toBeUndefined();
    });

    it('refuses a file whose folder is a file', async () => {
      fs.writeFileSync(path.join(root, 'folder'), 'a file');
      const file = modifiedFile('folder/file.txt');

      await expect(commitFile(file)).rejects.toThrow(`${path.join(root, 'folder')} is not a directory`);
    });

    it('fails with the error of the folder when it cannot be read', async () => {
      fs.writeFileSync(path.join(root, 'folder'), 'a file');
      const file = modifiedFile('folder/sub/file.txt');

      await expect(commitFile(file)).rejects.toThrow(/ENOTDIR/);
    });

    it('removes a deleted file that exists on disk, and marks it committed', async () => {
      const file = { path: path.join(root, 'file.txt'), contents: null, state: 'deleted' } as CommitFile;
      fs.writeFileSync(file.path, 'content');

      await commitFile(file);

      expect(fs.existsSync(file.path)).toBe(false);
      expect(file.stateCleared).toBe('deleted');
      expect(file.committed).toBe(true);
      expect(file.conflicterHistory).toEqual([{ state: 'deleted', committed: true }]);
    });

    it('marks a modified and a deleted file committed without touching the disk, with write false', async () => {
      const modified = modifiedFile('new.txt');
      const deleted = { path: path.join(root, 'file.txt'), contents: null, state: 'deleted' } as CommitFile;
      fs.writeFileSync(deleted.path, 'content');

      await commitFile(modified, { write: false });
      await commitFile(deleted, { write: false });

      expect(fs.existsSync(modified.path)).toBe(false);
      expect(fs.readFileSync(deleted.path, 'utf8')).toBe('content');
      expect(modified.conflicterHistory).toEqual([{ state: 'modified', committed: true }]);
      expect(deleted.conflicterHistory).toEqual([{ state: 'deleted', committed: true }]);
    });

    it('clears the state of a deleted file that is not on disk, without a commit', async () => {
      const file = { path: path.join(root, 'file.txt'), contents: null, state: 'deleted' } as CommitFile;

      await commitFile(file);

      expect(file.state).toBeUndefined();
      expect(file.stateCleared).toBe('deleted');
      expect(file.committed).toBeUndefined();
      expect(file.conflicterHistory).toEqual([{ state: 'deleted', committed: false }]);
    });

    it('writes nothing for a file without state, like one a conflict resolver skipped', async () => {
      const file = modifiedFile('file.txt');
      delete file.state;

      await commitFile(file);

      expect(fs.existsSync(file.path)).toBe(false);
      expect(file.committed).toBeUndefined();
    });
  });

  describe('createCommitTransform()', () => {
    it('commits in memory with write false', async () => {
      const file = modifiedFile('a.txt');

      await pipeline([Readable.from([file]), createCommitTransform({ write: false }), passthrough()] as any[]);

      expect(fs.existsSync(file.path)).toBe(false);
      expect(file.committed).toBe(true);
    });

    it('commits each file and forwards it', async () => {
      const files = [modifiedFile('a.txt', 'a'), modifiedFile('b.txt', 'b')];
      const forwarded: CommitFile[] = [];

      // The transforms are streams, typed as the functions mem-fs also takes.
      await pipeline([
        Readable.from(files),
        createCommitTransform(),
        passthrough((file: CommitFile) => {
          forwarded.push(file);
        }),
      ] as any[]);

      // The files are committed concurrently, in no order.
      expect(new Set(forwarded)).toEqual(new Set(files));
      expect(forwarded).toHaveLength(2);
      expect(fs.readFileSync(path.join(root, 'a.txt'), 'utf8')).toBe('a');
      expect(fs.readFileSync(path.join(root, 'b.txt'), 'utf8')).toBe('b');
      expect(files.every(file => file.committed)).toBe(true);
    });

    it('fails the commit with the error of a file', async () => {
      const file = modifiedFile('file.txt');
      file.contents = null;

      await expect(pipeline([Readable.from([file]), createCommitTransform()] as any[])).rejects.toThrow('cannot write an empty file');
    });
  });
});
