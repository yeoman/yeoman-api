import fs from 'node:fs/promises';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { type FileTransform } from 'mem-fs';
import { createFileTransform } from './file-transform.ts';
import { type CommitFile, clearFileState, isFilePending, markCommitted } from './state.ts';

const isMissing = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT';

const write = async (file: CommitFile): Promise<void> => {
  if (!file.contents) {
    throw new Error(`${file.path} cannot write an empty file`);
  }

  const directory = path.dirname(file.path);
  try {
    const directoryStat = await fs.stat(directory);
    if (!directoryStat.isDirectory()) {
      throw new Error(`${directory} is not a directory`);
    }
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }

    await fs.mkdir(directory, { recursive: true });
  }

  const mode = file.stat?.mode;
  await fs.writeFile(file.path, file.contents, { mode });

  // The mode of `writeFile()` applies to a file it creates only.
  if (mode != null) {
    const { mode: writtenMode } = await fs.stat(file.path);
    if ((writtenMode & 0o777) !== (mode & 0o777)) {
      await fs.chmod(file.path, mode);
    }
  }
};

export type CommitOptions = {
  /**
   * Write to the disk, true by default: else the files are marked committed only, like in a commit in memory. A deleted
   * file is still looked up on the disk, as mem-fs-editor does: one that is not there, like in a generation in memory,
   * has its state cleared without a commit.
   */
  write?: boolean;
};

/**
 * Commit a file to the disk as mem-fs-editor does: a modified file is written, a deleted one that exists on disk is
 * removed, and both are marked committed. Any other file, like one a conflict resolver skipped, has its state cleared.
 * The conflicter state of the file is moved to its conflicter history with the state it had.
 */
export const commitFile = async (file: CommitFile, { write: writeToDisk = true }: CommitOptions = {}): Promise<void> => {
  if (file.state === 'modified') {
    if (writeToDisk) {
      await write(file);
    }

    markCommitted(file);
  } else if (file.state === 'deleted' && isFilePending(file)) {
    if (writeToDisk) {
      await fs.rm(file.path, { recursive: true });
    }

    markCommitted(file);
  } else {
    clearFileState(file);
  }
};

/**
 * The last transform of a commit: commits each file with `commitFile()`, one file at a time, in the order they come, as
 * the commit of mem-fs-editor does, and forwards it.
 */
export const createCommitTransform = <F extends CommitFile = CommitFile>(options: CommitOptions = {}): Duplex & FileTransform<F> =>
  createFileTransform<F>('commit', async file => commitFile(file, options), { modifiedOnly: false });
