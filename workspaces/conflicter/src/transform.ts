import path from 'node:path';
import type { InputOutputAdapter } from '@yeoman/adapter/types';
import { transformFileField } from '@yeoman/transform';
import { type FileTransform } from 'mem-fs';
import { type ConflicterFile, type ConflicterOptions, createConflicterTransform } from './conflicter.ts';
import { type CommitFile, isFilePending } from './state.ts';
import { createYoResolveTransform } from './yo-resolve.ts';

export const forceFileTransform = (pattern: string): FileTransform<CommitFile> =>
  transformFileField<'conflicter', ConflicterFile>('conflicter', 'force', { pattern, filter: isFilePending });

/** Force the yeoman files: the `.yo-rc.json`, the `.yo-rc-global.json` and the `.yo-resolve` files, with their name. */
export const forceYoFiles = ({ yoResolveFileName = '.yo-resolve' }: { yoResolveFileName?: string } = {}): FileTransform<CommitFile> =>
  forceFileTransform(`**/{.yo-rc.json,${yoResolveFileName},.yo-rc-global.json}`);

export type ConflicterTransformsOptions = ConflicterOptions & {
  /** When set to true, the `.yo-resolve` files are not read. */
  skipYoResolve?: boolean;
  /** The name of the `.yo-resolve` files, read and written. Defaults to `.yo-resolve`. */
  yoResolveFileName?: string;
};

/**
 * The files the transforms of `createConflicterTransforms` take: the pending files, and the `.yo-resolve` files,
 * where the conflicter writes the files to skip.
 * @deprecated The transforms check only the pending files and forward the others untouched: pipe them every file.
 */
export const createConflicterFilter =
  ({ yoResolveFileName = '.yo-resolve' }: Pick<ConflicterTransformsOptions, 'yoResolveFileName'> = {}) =>
  (file: CommitFile): boolean =>
    isFilePending(file) || path.basename(file.path) === yoResolveFileName;

/**
 * The transforms of a commit through the conflicter, in their order: the status of the `.yo-resolve` files
 * (unless `skipYoResolve`), the yeoman files forced, and the conflicter.
 * Pipe them every file: each checks only the pending files and forwards the others untouched. Commit the files they
 * forward.
 */
export const createConflicterTransforms = (
  adapter: InputOutputAdapter,
  { skipYoResolve, yoResolveFileName, ...conflicterOptions }: ConflicterTransformsOptions = {},
): Array<FileTransform<CommitFile>> => [
  ...(skipYoResolve ? [] : [createYoResolveTransform({ yoResolveFileName })]),
  forceYoFiles({ yoResolveFileName }),
  createConflicterTransform(adapter, { ...conflicterOptions, yoResolveFileName }),
];
