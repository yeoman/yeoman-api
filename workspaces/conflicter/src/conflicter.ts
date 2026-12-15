import fs from 'node:fs';
import { stat as fsStat, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Buffer } from 'node:buffer';
import type { InputOutputAdapter } from '@yeoman/adapter/types';
import type { ColoredMessage, QueuedAdapter } from '@yeoman/types';
import { isBinary } from '@yeoman/file-util';
import type expand from '@inquirer/expand';
import type { Separator } from '@inquirer/expand';
import {
  type Change,
  type ChangeObject,
  type DiffLinesOptionsNonabortable,
  type DiffWordsOptionsNonabortable,
  diffLines,
  diffWords,
} from 'diff';
import { type FileTransform, loadFile } from 'mem-fs';
import { binaryDiff } from './binary-diff.ts';
import { type CommitOptions, createCommitTransform } from './commit-file.ts';
import { type FileTransformOptions, type FileTransformRecord, createParallelFileTransform, recordFileState } from './file-transform.ts';
import { type CommitFile, clearFileState, isFilePending, setFileState } from './state.ts';

const statusToSkipFile = [
  /** Not written, the file of the store is left as it is: a dry run, or an identical file */
  'skip',
  /** Refused, the file of the store gets what is on the disk */
  'keep',
  /** Skip file and print diff */
  'diff',
  /** Skip file and add to .yo-resolve */
  'ignore',
] as const;

export type ConflicterLog = ['create', 'skip', 'identical', 'force', 'conflict'][number];

export type ConflicterStatus = ConflicterLog | (typeof statusToSkipFile)[number];

const fileShouldBeSkipped = (action: ConflicterStatus): action is (typeof statusToSkipFile)[number] =>
  (statusToSkipFile as readonly string[]).includes(action);

/**
 * Give a file refused its contents and its mode on the disk, for who reads it from the store later to read the file that
 * was kept. One that can't be read from the disk, like a new file or a directory, is left as it is.
 * @return whether its contents changed.
 */
const restoreFromDisk = async (file: CommitFile): Promise<boolean> => {
  const before = file.contents;
  try {
    const [stat, contents] = await Promise.all([fsStat(file.path), readFile(file.path)]);
    file.stat = stat;
    file.contents = contents;
  } catch {
    return false;
  }

  return !before?.equals(file.contents);
};

export type ConflicterAction = 'write' | 'abort' | 'diff' | 'reload' | 'force' | 'edit' | 'ask' | 'skip' | 'ignore';

export function setConflicterStatus<F extends ConflicterFile = ConflicterFile>(file: F, status?: ConflicterStatus): F {
  file.conflicter = status;
  return file;
}

type ConflicterData = {
  diskContents: Buffer;
};

export type ConflicterFile = CommitFile & {
  conflicter?: ConflicterStatus;
};

type ConflicterFileInternal = ConflicterFile & {
  relativePath: string;
  fileModeChanges?: [number, number];
  changesDetected?: boolean;
  binary?: boolean;
  conflicterChanges?: Change[];
  conflicterData?: ConflicterData;
};

type ConflictedFile = ConflicterFileInternal & {
  conflicterChanges: Change[];
  changesDetected: true;
  conflicterData: ConflicterData;
};

type ActionCallbackOptions = {
  file: ConflicterFileInternal | ConflictedFile;
  relativeFilePath: string;
  adapter: InputOutputAdapter;
};

type ValueActionCallback = (opt: ActionCallbackOptions) => ConflicterAction | Promise<ConflicterAction>;

type ActionChoices = Parameters<typeof expand<ConflicterAction | ValueActionCallback>>[0]['choices'];

type CustomizeActions = (actions: ActionChoices, options: { separator?: (separator?: string) => Separator }) => ActionChoices;

export type ConflicterOptions = {
  /** When set to true, we won't check for conflict. (the conflicter become a passthrough) */
  force?: boolean;
  /** When set to true, we will abort on first conflict. (used for testing reproducibility) */
  bail?: boolean;
  /** When set to true, whitespace changes should not generate a conflict. */
  ignoreWhitespace?: boolean;
  /** When set to true, identical files should be written to disc. */
  regenerate?: boolean;
  /** When set to true, no write operation will be executed. */
  dryRun?: boolean;
  /** Path to be used as reference for relative path. */
  cwd?: string;
  /** Custom diff options */
  diffOptions?: DiffWordsOptionsNonabortable | DiffLinesOptionsNonabortable;
  /** Customize file actions */
  customizeActions?: CustomizeActions;
  /**
   * How the file transforms of the commit record their pass in the file state, given to them by `getTransformOptions()`.
   * Off by default.
   */
  record?: FileTransformRecord;
};

type ConflicterTransformOptions = { yoResolveFileName?: string };

export type BlockingCommitTransformOptions<F extends CommitFile = CommitFile> = ConflicterTransformOptions & {
  /** The files to commit before the others go on, like the configuration a formatter after it reads. */
  filter: (file: F) => boolean;
  /**
   * The transforms of these files before the conflicter, like the formatters, in their order. They get the `.yo-resolve`
   * file of the `cwd` too. A stream goes in one pipeline only: give the others their own.
   */
  transforms?: Array<FileTransform<F>>;
  /** The options of the commit of these files, the ones of the commit of the others. */
  commit?: CommitOptions;
};

const prepareChange = (changes: string, prefix: string) =>
  changes
    .split('\n')
    .map((line, index, array) => (array.length - 1 === index ? line : `${prefix}${line}`))
    .join('\n');

/**
 * The Conflicter is a module that can be used to detect conflict between files. Each
 * Generator file system helpers pass files through this module to make sure they don't
 * break a user file.
 *
 * When a potential conflict is detected, we prompt the user and ask them for
 * confirmation before proceeding with the actual write.
 */
export class Conflicter {
  readonly adapter: InputOutputAdapter;
  force: boolean;
  bail: boolean;
  ignoreWhitespace: boolean;
  regenerate: boolean;
  dryRun: boolean;
  cwd: string;
  diffOptions?: DiffWordsOptionsNonabortable | DiffLinesOptionsNonabortable;
  customizeActions: CustomizeActions;
  record: FileTransformRecord;

  constructor(adapter: InputOutputAdapter, options?: ConflicterOptions) {
    this.adapter = adapter;
    this.force = options?.force ?? false;
    this.bail = options?.bail ?? false;
    this.ignoreWhitespace = options?.ignoreWhitespace ?? false;
    this.regenerate = options?.regenerate ?? false;
    this.dryRun = options?.dryRun ?? false;
    this.cwd = path.resolve(options?.cwd ?? process.cwd());
    this.diffOptions = options?.diffOptions;
    this.customizeActions = options?.customizeActions ?? (actions => actions);
    this.record = options?.record ?? false;

    if (this.bail) {
      // Bail conflicts with force option, if bail set force to false.
      this.force = false;
    }
  }

  /**
   * The options of this conflicter shared by the file transforms of a commit, to give to `createParallelFileTransform()`
   * or `createFileTransform()`: how they record their pass.
   */
  getTransformOptions(): Pick<FileTransformOptions, 'record'> {
    return { record: this.record };
  }

  private log(file: ConflicterFileInternal, adapter: InputOutputAdapter = this.adapter) {
    const logStatus = file.conflicter;
    if (logStatus) {
      const logLevel = fileShouldBeSkipped(logStatus) ? 'skip' : logStatus;
      if (adapter.log[logLevel]) {
        adapter.log[logLevel](file.relativePath);
      }
    }
  }

  /**
   * Print the file differences to console
   *
   * @param  {Object}   file File object respecting this interface: { path, contents }
   */
  private async _printDiff({ file, adapter }: { file: ConflictedFile; adapter?: InputOutputAdapter }) {
    const destinationAdapter = adapter ?? this.adapter;
    if (file.binary === undefined) {
      file.binary = isBinary(file.path, file.contents ?? undefined);
    }

    if (file.binary) {
      destinationAdapter.log.writeln(binaryDiff(file.path, file.contents ?? undefined));
      return;
    }

    const colorLines = (colored: ColoredMessage): ColoredMessage[] => {
      if (colored.color) {
        const lines = colored.message.split('\n');
        const returnValue: ColoredMessage[] = [];
        for (const [index, message] of lines.entries()) {
          // Empty message can be ignored
          if (message) {
            returnValue.push({ message, color: colored.color });
          }

          if (index + 1 < lines.length) {
            returnValue.push({ message: '\n' });
          }
        }

        return returnValue;
      }

      return [colored];
    };

    const messages: ColoredMessage[][] = file.conflicterChanges
      ?.map((change: Change): ColoredMessage => {
        if (change.added) {
          return { color: 'added', message: prepareChange(change.value, '+') };
        }

        if (change.removed) {
          return { color: 'removed', message: prepareChange(change.value, '-') };
        }

        return { message: prepareChange(change.value, ' ') };
      })
      .map((colored: ColoredMessage): ColoredMessage[] => colorLines(colored));

    if (file.fileModeChanges) {
      destinationAdapter.log.colored([
        { message: `\nold mode ${file.fileModeChanges[0]}`, color: 'removed' },
        { message: `\nnew mode ${file.fileModeChanges[1]}`, color: 'added' },
        { message: '\n' },
      ]);
    }

    if (messages) {
      destinationAdapter.log.colored([
        { message: '\n' },
        { message: 'removed', color: 'removed' },
        { message: '' },
        { message: 'added', color: 'added' },
        { message: '\n\n' },
        ...messages.flat(),
        { message: '\n\n' },
      ]);
    }
  }

  /**
   * Detect conflicts between file contents at `filepath` with the `contents` passed to the
   * function
   *
   * If `filepath` points to a folder, we'll always return true.
   *
   * Based on detect-conflict module
   *
   * @param  {import('vinyl')} file File object respecting this interface: { path, contents }
   * @return {Boolean} `true` if there's a conflict, `false` otherwise.
   */
  private async _detectConflict(file: ConflicterFileInternal): Promise<boolean> {
    let { contents } = file;
    const { stat } = file;
    const filepath = path.resolve(file.path);

    // If file path point to a directory, then it's not safe to write
    const diskStat = await fsStat(filepath);
    if (diskStat.isDirectory()) {
      return true;
    }

    if (stat?.mode && diskStat.mode !== stat.mode) {
      file.fileModeChanges = [Number.parseInt(diskStat.mode.toString(8), 10), Number.parseInt(stat.mode.toString(8), 10)];
    }

    if (file.binary === undefined) {
      file.binary = isBinary(file.path, file.contents ?? undefined);
    }

    const diskContents = await readFile(path.resolve(filepath));

    if (!Buffer.isBuffer(contents)) {
      contents = Buffer.from(contents ?? '', 'utf8');
    }

    if (file.binary) {
      return Boolean(file.fileModeChanges) || diskContents.toString('hex') !== contents.toString('hex');
    }

    let modified: boolean;
    // The diff gives no result when an option makes it give up (maxEditLength, timeout).
    let changes: ChangeObject<string>[] | undefined;
    if (this.ignoreWhitespace) {
      changes = diffWords(diskContents.toString(), contents.toString(), this.diffOptions);
      modified = changes ? changes.some(change => change.value?.trim() && (change.added || change.removed)) : true;
    } else {
      changes = diffLines(diskContents.toString(), contents.toString(), this.diffOptions);
      modified = changes ? changes.length > 0 && (changes.length > 1 || changes[0].added || changes[0].removed) : true;
    }

    if (modified) {
      file.conflicterChanges = changes;
      file.conflicterData = { diskContents };
    }

    return Boolean(file.fileModeChanges) || modified;
  }

  /**
   * Check if a file conflict with the current version on the user disk
   *
   * A basic check is done to see if the file exists, if it does:
   *
   *   1. Read its content from  `fs`
   *   2. Compare it with the provided content
   *   3. If identical, mark it as is and skip the check
   *   4. If diverged, prepare and show up the file collision menu
   *
   * @param file - Vinyl file
   * @return Promise the Vinyl file
   */
  async checkForCollision(file: ConflicterFile): Promise<ConflicterFileInternal> {
    let internalFile = file as ConflicterFileInternal;
    internalFile.relativePath = path.relative(this.cwd, file.path);

    if (!internalFile.conflicter) {
      internalFile = await this._checkForCollision(internalFile);
    }

    if (internalFile.conflicter === 'conflict' && !this.bail && !this.dryRun) {
      const conflictedFile: ConflictedFile = internalFile as ConflictedFile;

      if ((this.adapter as any).queue) {
        const queuedFile = await (this.adapter as QueuedAdapter).queue(async adapter => {
          const file = await this.ask(adapter, conflictedFile);
          this.log(file, adapter);
          return file;
        });
        /* c8 ignore next 3 */
        if (!queuedFile) {
          throw new Error('A conflicter file was not returned');
        }

        internalFile = queuedFile;
      } else {
        /* c8 ignore next 3 */
        internalFile = await this.ask(this.adapter, conflictedFile);
        this.log(internalFile);
      }
    } else {
      this.log(internalFile);
    }

    if (internalFile.changesDetected && this.bail) {
      if (internalFile.conflicterChanges) {
        await this._printDiff({ file: internalFile as ConflictedFile });
      }

      this.adapter.log.writeln('Aborting ...');
      const error = new Error(`Process aborted by conflict: ${internalFile.relativePath}`);
      (error as any).file = internalFile;
      throw error;
    }

    // Refused, by the user or by a status given before, like the one of a .yo-resolve file. The skip of a dry run and of an
    // identical file is set below.
    if (internalFile.conflicter === 'skip') {
      setConflicterStatus(internalFile, 'keep');
    }

    if (this.dryRun) {
      if (internalFile.conflicterChanges) {
        await this._printDiff({ file: internalFile as ConflictedFile });
      }

      setConflicterStatus(internalFile, 'skip');
    }

    if (!this.regenerate && internalFile.conflicter === 'identical') {
      setConflicterStatus(internalFile, 'skip');
    }

    return internalFile;
  }

  private async _checkForCollision(file: ConflicterFileInternal): Promise<ConflicterFileInternal> {
    if (!fs.existsSync(file.path)) {
      file.changesDetected = true;
      setConflicterStatus(file, 'create');
      return file;
    }

    if (this.force) {
      setConflicterStatus(file, 'force');
      return file;
    }

    if (await this._detectConflict(file)) {
      file.changesDetected = true;
      setConflicterStatus(file, 'conflict');
      return file;
    }

    setConflicterStatus(file, 'identical');
    return file;
  }

  private async ask(adapter: InputOutputAdapter, file: ConflictedFile): Promise<ConflictedFile> {
    if (this.force) {
      setConflicterStatus(file, 'force');
      return file;
    }

    adapter.log.conflict(file.relativePath);
    const action = await this._ask({ file, counter: 1, adapter });
    setConflicterStatus(file, action);
    return file;
  }

  /**
   * Actual prompting logic
   * @private
   * @param {import('vinyl')} file vinyl file object
   * @param {Number} counter prompts
   */
  private async _ask({
    file,
    counter,
    adapter,
  }: {
    file: ConflictedFile;
    counter: number;
    adapter: InputOutputAdapter;
  }): Promise<ConflicterStatus> {
    // Only offer diff option for files
    const fileStat = await fsStat(file.path);
    const message = `Overwrite ${file.relativePath}?`;
    const { separator } = adapter as any;

    const result = await adapter.prompt<{ action: ConflicterAction | ValueActionCallback }>([
      {
        name: 'action',
        type: 'expand',
        message,
        choices: this.customizeActions(
          [
            {
              key: 'y',
              name: 'overwrite',
              value: 'write',
            },
            {
              key: 'n',
              name: 'do not overwrite',
              value: 'skip',
            },
            {
              key: 'a',
              name: 'overwrite this and all others',
              value: 'force',
            },
            ...(fileStat.isFile()
              ? ([
                  {
                    key: 'd',
                    name: 'show the differences between the old and the new',
                    value: 'diff',
                  },
                ] as const)
              : []),
            {
              key: 'x',
              name: 'abort',
              value: 'abort',
            },
            ...(separator ? [separator()] : []),
            ...(fileStat.isFile()
              ? ([
                  {
                    key: 'r',
                    name: 'reload file (experimental)',
                    value: 'reload',
                  },
                  {
                    key: 'e',
                    name: 'edit file (experimental)',
                    value: 'edit',
                  },
                  {
                    key: 'i',
                    name: 'ignore, do not overwrite and remember (experimental)',
                    value: 'ignore',
                  },
                ] as const)
              : []),
          ],
          { separator },
        ),
      },
    ]);

    let { action } = result;
    if (typeof action === 'function') {
      action = await action.call(this, { file, relativeFilePath: file.relativePath, adapter });
    }

    if (action === 'abort') {
      adapter.log.writeln('Aborting ...');
      throw new Error('Process aborted by user');
    }

    if (action === 'diff') {
      await this._printDiff({ file, adapter });

      counter++;
      if (counter === 5) {
        throw new Error(`Recursive error ${message}`);
      }

      return this._ask({ file, counter, adapter });
    }

    if (action === 'force') {
      this.force = true;
      return 'force';
    }

    if (action === 'write') {
      return 'force';
    }

    if (action === 'reload') {
      if (await this._detectConflict(file)) {
        action = 'ask';
      } else {
        return 'identical';
      }
    }

    if (action === 'edit') {
      const answers = await adapter.prompt<{ content?: string }>([
        {
          name: 'content',
          type: 'editor',
          default: file.contents?.toString(),
          postfix: path.extname(file.path),
          message: `Edit ${file.relativePath}`,
        },
      ]);
      file.contents = Buffer.from(answers.content ?? '', 'utf8');
      if (await this._detectConflict(file)) {
        action = 'ask';
      } else {
        return 'skip';
      }
    }

    if (action === 'ask') {
      return this._ask({ file, counter, adapter });
    }

    if (!['skip', 'ignore'].includes(action)) {
      adapter.log.info(`Unknown conflicter action: ${action}`);
    }

    // An action that gives no status must not write the file.
    return (action as ConflicterStatus | undefined) ?? 'skip';
  }

  createTransform({ yoResolveFileName }: ConflicterTransformOptions = {}): FileTransform<CommitFile> {
    const yoResolveFilePath = path.resolve(this.cwd, yoResolveFileName ?? '.yo-resolve');
    const { record } = this;
    let yoResolveFile: ConflicterFileInternal;
    let yoResolveContents = '';

    // The conflicter changes the contents of a refused file, and of the .yo-resolve file it appends to, only.
    const recordChange = (file: CommitFile, before: Buffer | null): void => {
      if (record) {
        recordFileState(file, {
          name: 'conflicter',
          changed: true,
          ...(typeof record === 'object' && record.contents && { contents: before }),
        });
      }
    };

    return createParallelFileTransform<ConflicterFileInternal>(
      'conflicter',
      async (file: ConflicterFileInternal) => {
        if (file.path === yoResolveFilePath && !isFilePending(file)) {
          // Not pending, it is only held back, for the ignored files to be appended to it.
          yoResolveFile = file;
          return false;
        }

        const conflicterFile = await this.checkForCollision(file);
        const action = conflicterFile.conflicter;

        delete conflicterFile.conflicter;
        delete conflicterFile.changesDetected;
        delete conflicterFile.binary;
        delete conflicterFile.conflicterChanges;
        delete conflicterFile.fileModeChanges;

        if (action) {
          if (action === 'ignore') {
            // Not `keep`, which the versions up to 4.7.0 don't know: they would overwrite the file without asking.
            yoResolveContents += `${file.relativePath} skip\n`;
          } else if (action === 'diff') {
            try {
              const stat = await fsStat(file.path);
              if (stat.isFile()) {
                await this._printDiff({ file: conflicterFile as ConflictedFile });
              }
            } catch {
              // ignore
            }
          }

          if (fileShouldBeSkipped(action)) {
            const before = conflicterFile.contents;
            if (action !== 'skip' && (await restoreFromDisk(conflicterFile))) {
              recordChange(conflicterFile, before);
            }

            clearFileState(conflicterFile);
          }
        }

        if (file.path === yoResolveFilePath) {
          yoResolveFile = file;
          return false;
        }

        return true;
      },
      {
        // Every file comes, the deleted ones and the .yo-resolve file included, but only the pending ones are checked.
        modifiedOnly: false,
        filter: file => isFilePending(file) || file.path === yoResolveFilePath,
        flush(push) {
          if (yoResolveContents) {
            yoResolveFile ??= loadFile(yoResolveFilePath) as unknown as ConflicterFileInternal;
            setFileState(yoResolveFile, 'modified');
            const before = yoResolveFile.contents;
            yoResolveFile.contents = Buffer.from((before?.toString() ?? '') + yoResolveContents);
            recordChange(yoResolveFile, before);
            push(yoResolveFile);
          } else if (yoResolveFile) {
            push(yoResolveFile);
          }
        },
      },
    ) as unknown as FileTransform<CommitFile>;
  }

  /**
   * A transform committing the files of the filter, and the `.yo-resolve` file of the `cwd`, through this conflicter
   * before any file goes on, for the next transforms to read them as they are on the disk, written or refused.
   * Every file is held until the last one came: the committed files are forwarded first, no longer pending, and the
   * others after them, untouched.
   */
  createBlockingCommitTransform<F extends CommitFile = CommitFile>({
    filter,
    yoResolveFileName,
    transforms = [],
    commit,
  }: BlockingCommitTransformOptions<F>): FileTransform<F> {
    const yoResolveFilePath = path.resolve(this.cwd, yoResolveFileName ?? '.yo-resolve');
    const blocking: F[] = [];
    const others: F[] = [];

    return createParallelFileTransform<F>(
      'blocking-commit',
      file => {
        (file.path === yoResolveFilePath || filter(file) ? blocking : others).push(file);
        return false;
      },
      {
        modifiedOnly: false,
        flush: async push => {
          const committed: F[] = [];
          // Waits for the end of the pipeline, not for each file: one a transform drops or holds doesn't block it.
          await pipeline([
            Readable.from(blocking),
            // Streams, or functions of an async iterable, which a pipeline takes both.
            ...(transforms as unknown as NodeJS.ReadWriteStream[]),
            this.createTransform({ yoResolveFileName }) as unknown as NodeJS.ReadWriteStream,
            createCommitTransform(commit),
            new Writable({
              objectMode: true,
              write(file: F, _encoding, callback) {
                committed.push(file);
                callback();
              },
            }),
          ]);

          for (const file of [...committed, ...others]) {
            push(file);
          }
        },
      },
    ) as unknown as FileTransform<F>;
  }
}

export const createConflicterTransform = (
  adapter: InputOutputAdapter,
  { yoResolveFileName, ...conflicterOptions }: ConflicterOptions & ConflicterTransformOptions = {},
): FileTransform<CommitFile> => new Conflicter(adapter, conflicterOptions).createTransform({ yoResolveFileName });
