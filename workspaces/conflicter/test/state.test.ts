import { Buffer } from 'node:buffer';
import path from 'node:path';
import { create } from 'mem-fs';
import { beforeEach, describe, expect, it } from 'expect-node';

import {
  CONFLICTER_HISTORY_LIMIT,
  type StatefulFile,
  clearFileState,
  getConflicterState,
  isFilePending,
  markCommitted,
  resetFile,
  setConflicterState,
  setFileState,
} from '../src/state.ts';

const fixtureFile = path.join(import.meta.dirname, 'fixtures', 'state-file.txt');

/** What the commit of mem-fs-editor 12.x does to a file: it knows neither conflicterState nor conflicterHistory. */
const commitLike12 = (file: StatefulFile): void => {
  file.committed = true;
  if (file.state != null) {
    file.stateCleared = file.state;
  }

  delete file.state;
  delete file.isNew;
};

/** The conflicter state of the passes of the transforms of these names. */
const passes = (...names: string[]) => ({ passes: names.map(name => ({ name, changed: true })) });

describe('state', () => {
  let file: StatefulFile;

  beforeEach(() => {
    file = { path: '' };
  });

  it('setFileState()', () => {
    setFileState(file, 'modified');

    expect(file.state).toBe('modified');

    setFileState(file, 'deleted');

    expect(file.state).toBe('deleted');

    setFileState(file, undefined);

    expect(file.state).toBeUndefined();
    expect('state' in file).toBe(false);
  });

  it('resetFile()', () => {
    file.state = 'modified';
    file.isNew = true;
    file.stateCleared = 'deleted';
    file.committed = true;
    file.conflicterState = passes('pending');
    file.conflicterHistory = [{ state: 'modified', committed: true }];

    resetFile(file);

    expect(Object.keys(file)).toEqual(['path']);
  });

  it('setConflicterState()', () => {
    setConflicterState(file, passes('a'));
    setConflicterState(file, passes('a', 'b'));

    expect(file.conflicterState).toEqual(passes('a', 'b'));
  });

  describe('getConflicterState()', () => {
    it('gives the conflicter state of a file', () => {
      setFileState(file, 'modified');
      setConflicterState(file, passes('pending'));

      expect(getConflicterState(file)).toEqual(passes('pending'));
    });

    it('gives the conflicter state set directly, which no clear makes stale', () => {
      file.conflicterState = passes('pending');
      commitLike12(file);

      expect(getConflicterState(file)).toEqual(passes('pending'));
    });

    it('gives nothing for a file without conflicter state', () => {
      expect(getConflicterState(file)).toBeUndefined();
    });

    it('drops the conflicter state of a file whose state a committer that does not know it cleared', () => {
      setFileState(file, 'modified');
      setConflicterState(file, passes('pending'));
      file.committed = true;
      commitLike12(file);

      expect(getConflicterState(file)).toBeUndefined();
      expect(file.conflicterState).toBeUndefined();
    });

    it('drops the conflicter state of a file first committed by a committer that does not know it', () => {
      setConflicterState(file, passes('pending'));
      setFileState(file, 'modified');
      commitLike12(file);

      expect(getConflicterState(file)).toBeUndefined();
    });

    it('keeps the conflicter state of a file committed before it was set', () => {
      setFileState(file, 'modified');
      markCommitted(file);
      setConflicterState(file, passes('pending'));

      expect(getConflicterState(file)).toEqual(passes('pending'));
    });

    it('merges new values only into a conflicter state still valid', () => {
      setFileState(file, 'modified');
      setConflicterState(file, passes('stale'));
      commitLike12(file);
      setConflicterState(file, passes('fresh'));

      expect(getConflicterState(file)).toEqual(passes('fresh'));
    });
  });

  describe('clearFileState()', () => {
    it('moves state to stateCleared and clears isNew', () => {
      file.state = 'modified';
      file.isNew = true;

      clearFileState(file);

      expect(file.state).toBeUndefined();
      expect('state' in file).toBe(false);
      expect(file.stateCleared).toBe('modified');
      expect(file.isNew).toBeUndefined();
    });

    it('leaves stateCleared unset when state is undefined', () => {
      file.isNew = false;

      clearFileState(file);

      expect(file.state).toBeUndefined();
      expect(file.stateCleared).toBeUndefined();
      expect(file.isNew).toBeUndefined();
    });

    it('moves the conflicter state with the state to the end of conflicterHistory', () => {
      setFileState(file, 'modified');
      setConflicterState(file, passes('first'));
      clearFileState(file);

      setFileState(file, 'deleted');
      clearFileState(file);

      expect(file.conflicterState).toBeUndefined();
      expect('conflicterState' in file).toBe(false);
      expect(file.conflicterHistory).toEqual([
        { ...passes('first'), state: 'modified', committed: false },
        { state: 'deleted', committed: false },
      ]);
    });

    it('keeps no entry for a file without state, dropping its passes', () => {
      setConflicterState(file, passes('pending'));
      clearFileState(file);

      expect(file.conflicterHistory).toBeUndefined();
      expect(file.conflicterState).toBeUndefined();
      expect(file.stateCleared).toBeUndefined();
    });

    it('keeps the contents of the file at the clear when a pass recorded contents', () => {
      const contents = Buffer.from('formatted');
      const withContents = { ...file, contents } as StatefulFile;
      setFileState(withContents, 'modified');
      setConflicterState(withContents, { passes: [{ name: 'formatter', changed: true, contents: Buffer.from('raw') }] });
      markCommitted(withContents);

      setFileState(file, 'modified');
      setConflicterState(file, passes('formatter'));
      markCommitted(file);

      expect(withContents.conflicterHistory?.[0].contents).toBe(contents);
      expect(file.conflicterHistory?.[0]).not.toHaveProperty('contents');
    });

    it('records nothing for a file without state nor conflicter state', () => {
      clearFileState(file);

      expect(file.conflicterHistory).toBeUndefined();
    });

    it('records no stale conflicter state', () => {
      setFileState(file, 'modified');
      setConflicterState(file, passes('stale'));
      commitLike12(file);
      setFileState(file, 'deleted');
      clearFileState(file);

      expect(file.conflicterHistory).toEqual([{ state: 'deleted', committed: false }]);
    });
  });

  describe('markCommitted()', () => {
    it('records a commit in conflicterHistory', () => {
      setFileState(file, 'modified');
      setConflicterState(file, passes('pending'));
      markCommitted(file);

      expect(file.conflicterHistory).toEqual([{ ...passes('pending'), state: 'modified', committed: true }]);
    });

    it('keeps the keys of the conflicter state apart from the state of the entry', () => {
      setFileState(file, 'modified');
      setConflicterState(file, passes('state', 'committed'));
      markCommitted(file);

      expect(file.conflicterHistory).toEqual([{ ...passes('state', 'committed'), state: 'modified', committed: true }]);
    });

    it('keeps the last clears of a file only, the oldest first', () => {
      for (const cycle of [1, 2, 3]) {
        setFileState(file, 'modified');
        setConflicterState(file, passes(`cycle ${cycle}`));
        markCommitted(file);
      }

      expect(file.conflicterHistory).toEqual([
        { ...passes('cycle 2'), state: 'modified', committed: true },
        { ...passes('cycle 3'), state: 'modified', committed: true },
      ]);
      expect(file.conflicterHistory).toHaveLength(CONFLICTER_HISTORY_LIMIT);
    });

    it('marks a modified file committed and clears pending state', () => {
      file.state = 'modified';
      file.isNew = true;

      markCommitted(file);

      expect(file.committed).toBe(true);
      expect(file.state).toBeUndefined();
      expect('state' in file).toBe(false);
      expect(file.stateCleared).toBe('modified');
      expect(file.isNew).toBeUndefined();
    });

    it('preserves deleted state in stateCleared', () => {
      file.state = 'deleted';
      file.isNew = false;

      markCommitted(file);

      expect(file.committed).toBe(true);
      expect(file.state).toBeUndefined();
      expect(file.stateCleared).toBe('deleted');
      expect(file.isNew).toBeUndefined();
    });

    it('defaults stateCleared to modified when no pending state exists', () => {
      file.isNew = true;

      markCommitted(file);

      expect(file.committed).toBe(true);
      expect(file.state).toBeUndefined();
      expect(file.stateCleared).toBe('modified');
      expect(file.isNew).toBeUndefined();
    });
  });

  describe('isFilePending()', () => {
    it('unknown state', () => {
      expect(isFilePending(file)).toBe(false);
    });

    it('modified state', () => {
      setFileState(file, 'modified');

      expect(isFilePending(file)).toBe(true);
    });

    it('delete state and new file', () => {
      file.path = 'foo';
      setFileState(file, 'deleted');

      expect(isFilePending(file)).toBe(false);
      expect(file.isNew).toBe(true);
    });

    it('delete state and existing file', () => {
      file.path = fixtureFile;
      setFileState(file, 'deleted');

      expect(isFilePending(file)).toBe(true);
      expect(file.isNew).toBe(false);
    });

    it('reuses cached isNew value without re-checking disk', () => {
      file.path = fixtureFile;
      file.isNew = true;
      setFileState(file, 'deleted');

      expect(isFilePending(file)).toBe(false);
    });
  });

  it('works directly on a vinyl file from Store', () => {
    const store = create();
    const storeFile = store.get(fixtureFile);

    expect(isFilePending(storeFile)).toBe(false);

    setFileState(storeFile, 'modified');

    expect(isFilePending(storeFile)).toBe(true);

    markCommitted(storeFile);

    expect(storeFile['committed']).toBe(true);
    expect(storeFile['stateCleared']).toBe('modified');
    expect(isFilePending(storeFile)).toBe(false);
  });
});
