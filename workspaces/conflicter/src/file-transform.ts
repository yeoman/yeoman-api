import type { Buffer } from 'node:buffer';
import { type Duplex, Transform } from 'node:stream';
import { type FileTransform } from 'mem-fs';
import { transform } from 'p-transform';
import { type CommitFile, getConflicterState, setConflicterState } from './state.ts';

/**
 * A pass of a file transform, recorded under its name in the conflicter state of a file, and with it in its conflicter
 * history at its next commit.
 */
export type FileStateRecord = {
  /** Whether the pass changed the contents of the file. */
  changed: boolean;
  /** The contents of the file before the pass, when it changed them and the pass records them. */
  contents?: Buffer | null;
};

/**
 * Whether a file transform records its pass in the file state: `true` whether it changed the contents, and
 * `{ contents: true }` with the contents the file had before it, when it changed them.
 */
export type FileTransformRecord = boolean | { contents?: boolean };

export type FileTransformOptions<F extends CommitFile = CommitFile> = {
  /**
   * Call the function on the modified files only, true by default: false calls it on every file, like a commit, a
   * deleted or an unmodified one. The other files are forwarded as they are.
   */
  modifiedOnly?: boolean;
  /** The files the function is called on, among the modified ones, or among every file with `modifiedOnly: false`. */
  filter?: (file: F) => boolean;
  /** Called once every file went through, with `push` to forward files it held back or adds. */
  flush?: (push: (file: F) => void) => Promise<void> | void;
  /**
   * Record the pass in the conflicter state of each file it is called on, under the name of the transform: whether it
   * changed the contents, and the contents the file had before it when it changed them and `contents` is set. Off by
   * default.
   */
  record?: FileTransformRecord;
};

/** Called on a file of the filter: it is forwarded, unless the function returns `false`, which holds it back. */
export type FileFunction<F extends CommitFile = CommitFile> = (file: F) => Promise<void | boolean> | void | boolean;

/** Record a pass of a file transform in the conflicter state of a file, under `name`, replacing an earlier one. */
const recordFileState = (file: CommitFile, name: string, record: FileStateRecord): void => {
  setConflicterState(file, { [name]: record });
};

/** The record of a pass of a file transform, until the next commit of the file. */
export const getFileStateRecord = (file: CommitFile, name: string): FileStateRecord | undefined =>
  getConflicterState(file)?.[name] as FileStateRecord | undefined;

const isFileModified = (file: CommitFile): boolean => file.state === 'modified';

const sameContents = (before: Buffer | null, after: Buffer | null): boolean =>
  before === after || (before !== null && after !== null && before.equals(after));

const createPass =
  <F extends CommitFile>(
    name: string,
    fileFunction: FileFunction<F>,
    { modifiedOnly = true, filter, record = false }: FileTransformOptions<F>,
  ) =>
  async (file: F): Promise<F | undefined> => {
    if ((modifiedOnly && !isFileModified(file)) || (filter && !filter(file))) {
      return file;
    }

    const before = file.contents;
    const forward = await fileFunction(file);
    if (record) {
      const changed = !sameContents(before, file.contents);
      recordFileState(file, name, {
        changed,
        ...(changed && typeof record === 'object' && record.contents && { contents: before }),
      });
    }

    return forward === false ? undefined : file;
  };

/**
 * A transform, named `name`, calling a function on each file, one file at a time, in the order they come: for a
 * function that can't run on several files at once. The files are forwarded in that order.
 */
export const createFileTransform = <F extends CommitFile = CommitFile>(
  name: string,
  fileFunction: FileFunction<F>,
  options: FileTransformOptions<F> = {},
): Duplex & FileTransform<F> => {
  const pass = createPass(name, fileFunction, options);
  const { flush } = options;
  return new Transform({
    objectMode: true,
    transform(file: F, _encoding, callback) {
      pass(file).then(
        passed => {
          callback(null, passed ?? undefined);
        },
        (error: unknown) => {
          callback(error as Error);
        },
      );
    },
    flush(callback) {
      // A flush throwing at once fails the stream as one that rejects.
      Promise.resolve()
        .then(async () => flush?.(file => this.push(file)))
        .then(
          () => {
            callback();
          },
          (error: unknown) => {
            callback(error as Error);
          },
        );
    },
  }) as unknown as Duplex & FileTransform<F>;
};

/**
 * A transform, named `name`, calling a function on the files concurrently, as p-transform does: the files are
 * forwarded as their call ends, in no order.
 */
export const createParallelFileTransform = <F extends CommitFile = CommitFile>(
  name: string,
  fileFunction: FileFunction<F>,
  options: FileTransformOptions<F> = {},
): Duplex & FileTransform<F> => {
  const pass = createPass(name, fileFunction, options);
  const { flush } = options;
  return transform<F>(
    pass,
    flush &&
      async function () {
        await flush(file => this.push(file));
      },
  ) as unknown as Duplex & FileTransform<F>;
};
