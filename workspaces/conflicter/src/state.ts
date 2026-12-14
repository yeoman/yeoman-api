// The state of a file in a mem-fs store, read and written as mem-fs and mem-fs-editor do, with what the conflicter keeps
// of the file until its next commit (`conflicterState`) and at its earlier clears (`conflicterHistory`), which they
// don't know.

import type { Buffer } from 'node:buffer';
import fs from 'node:fs';

export type FileState = 'modified' | 'deleted';

/** A pass of a file transform on a file, recorded in its conflicter state. */
export type FileStatePass = {
  /** The name of the transform. */
  name: string;
  /** Whether the pass changed the contents of the file. */
  changed: boolean;
  /** The contents of the file before the pass, when it changed them and the pass records them. */
  contents?: Buffer | null;
};

/** What is kept of a file until its next commit, cleared with its pending state. */
export type ConflicterState = {
  /** The passes of the file transforms on the file, in the order they ran. */
  passes?: FileStatePass[];
};

/**
 * A file at one of its clears: its state, whether the clear was a commit, the passes on it before, and the contents it
 * had at the clear when a pass recorded contents, so the output of its last pass is kept with them.
 */
export type ConflicterHistoryEntry = {
  state?: FileState;
  committed: boolean;
  passes?: FileStatePass[];
  contents?: Buffer | null;
};

export interface StatefulFile {
  path: string;
  committed?: boolean;
  isNew?: boolean;
  state?: FileState;
  stateCleared?: FileState;
  /**
   * What is kept of the file until its next commit, moved to `conflicterHistory` by `clearFileState`. Read it with
   * `getConflicterState`, which drops it when a committer that doesn't know it cleared the file.
   */
  conflicterState?: ConflicterState;
  /** The file at its last clears, the oldest first: at most `CONFLICTER_HISTORY_LIMIT` of them. */
  conflicterHistory?: ConflicterHistoryEntry[];
}

/**
 * A file of the store as the commit takes it: its state, its contents, and its mode. A file of mem-fs-editor is one.
 */
export interface CommitFile extends StatefulFile {
  stat?: { mode?: number } | null;
  contents: Buffer | null;
}

/** The clears a file keeps in its `conflicterHistory`: a store lasts one generation, which commits it a few times. */
export const CONFLICTER_HISTORY_LIMIT = 2;

const isFileNew = (file: StatefulFile): boolean => {
  file.isNew ??= !fs.existsSync(file.path);
  return file.isNew;
};

export const setFileState = (file: StatefulFile, state: FileState | undefined): void => {
  if (state === undefined) {
    delete file.state;
  } else {
    file.state = state;
  }
};

export const isFilePending = (file: StatefulFile): boolean => file.state === 'modified' || (file.state === 'deleted' && !isFileNew(file));

/**
 * What the file was when its conflicter state was set, kept on the conflicter state under a global symbol, so the
 * copies of this module of every package sharing the store read it, and out of its enumerable keys.
 */
const STATE_SINCE = Symbol.for('@yeoman/conflicter.state.since');

type StateSince = { state?: FileState; committed: boolean };

const isStateSince = (value: unknown): value is StateSince => typeof value === 'object' && value !== null && 'committed' in value;

const stateSince = (conflicterState: ConflicterState): StateSince | undefined => {
  const value: unknown = Object.getOwnPropertyDescriptor(conflicterState, STATE_SINCE)?.value;
  return isStateSince(value) ? value : undefined;
};

/**
 * The conflicter state of a file, or `undefined` when a committer that doesn't know it, like the commit of
 * mem-fs-editor, cleared the file since it was set: the file had a state and has none, or was committed.
 * A stale conflicter state is deleted.
 */
export const getConflicterState = (file: StatefulFile): ConflicterState | undefined => {
  const { conflicterState } = file;
  if (conflicterState == null) {
    return undefined;
  }

  const since = stateSince(conflicterState);
  if (since != null && ((since.state != null && file.state == null) || (!since.committed && Boolean(file.committed)))) {
    delete file.conflicterState;
    return undefined;
  }

  return conflicterState;
};

/**
 * Merge values into the conflicter state of a file, cleared at its next commit.
 */
export const setConflicterState = (file: StatefulFile, states: ConflicterState): void => {
  const conflicterState = { ...getConflicterState(file), ...states };
  Object.defineProperty(conflicterState, STATE_SINCE, {
    value: {
      ...(file.state != null && { state: file.state }),
      committed: Boolean(file.committed),
    } satisfies StateSince,
    configurable: true,
  });
  file.conflicterState = conflicterState;
};

const clearConflicterState = (file: StatefulFile, committed: boolean): void => {
  const { state } = file;
  const passes = getConflicterState(file)?.passes;
  // A file without state had nothing to commit: its clear is not kept, for the history to keep the ones that were.
  if (state != null) {
    const entry: ConflicterHistoryEntry = {
      state,
      committed,
      ...(passes != null && { passes }),
      ...(passes?.some(pass => 'contents' in pass) && { contents: (file as Partial<CommitFile>).contents }),
    };
    // A new array, for the history other code holds to stay as it read it.
    file.conflicterHistory = [...(file.conflicterHistory ?? []), entry].slice(-CONFLICTER_HISTORY_LIMIT);
  }

  if (state != null) {
    file.stateCleared = state;
  }

  setFileState(file, undefined);
  delete file.conflicterState;
  delete file.isNew;
};

/**
 * Clear the pending state of a file without a commit, like a conflict resolver skipping it: moves `state` to
 * `stateCleared`, and its passes with its state to the end of `conflicterHistory`. A file without state keeps no
 * entry: its passes are dropped.
 */
export const clearFileState = (file: StatefulFile): void => {
  clearConflicterState(file, false);
};

/**
 * Mark a file as committed without writing to disk: sets `committed` and
 * `stateCleared` (defaulting to `'modified'` when the file has no pending
 * state) and clears its pending state, recording a commit in `conflicterHistory`.
 */
export const markCommitted = (file: StatefulFile): void => {
  if (file.state == null) {
    setFileState(file, 'modified');
  }

  // Cleared before setting `committed`, which would make the conflicter state look cleared by another committer.
  clearConflicterState(file, true);
  file.committed = true;
};

/**
 * Delete all file state properties.
 */
export const resetFile = (file: StatefulFile): void => {
  setFileState(file, undefined);
  delete file.stateCleared;
  delete file.committed;
  delete file.isNew;
  delete file.conflicterState;
  delete file.conflicterHistory;
};
