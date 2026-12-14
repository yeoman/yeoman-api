import { describe, expect, it } from 'expect-node';
import * as commit from '../src/commit.ts';
import * as main from '../src/index.ts';

describe('exports', () => {
  it('gives the conflicter and its transforms', () => {
    expect(new Set(Object.keys(main))).toEqual(
      new Set([
        'Conflicter',
        'YoResolve',
        'createConflicterFilter',
        'createConflicterTransform',
        'createConflicterTransforms',
        'createYoResolveTransform',
        'forceFileTransform',
        'forceYoFiles',
        'getFileTransformOptions',
        'setConflicterStatus',
      ]),
    );
  });

  it('gives the transforms of a commit at /commit', () => {
    expect(new Set(Object.keys(commit))).toEqual(
      new Set(['createCommitTransform', 'createFileTransform', 'createParallelFileTransform', 'getFileStateRecord']),
    );
  });
});
