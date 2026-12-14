// `@yeoman/conflicter/commit`: the transforms of a commit, after the conflicter, and the file transforms that can record
// their pass in the file state.
export { type CommitOptions, createCommitTransform } from './commit-file.ts';
export {
  type FileFunction,
  type FileTransformOptions,
  type FileTransformRecord,
  createFileTransform,
  createParallelFileTransform,
  getFileStatePasses,
  getFileStateRecord,
} from './file-transform.ts';
export type { FileStatePass } from './state.ts';
