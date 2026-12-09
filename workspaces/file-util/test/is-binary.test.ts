import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'expect-node';
import { isBinary } from '../src/index.ts';

describe('isBinary', () => {
  let folder: string;

  beforeAll(() => {
    folder = mkdtempSync(path.join(tmpdir(), 'yeoman-file-util-'));
    writeFileSync(path.join(folder, 'binary'), Buffer.from([0, 1, 2, 3, 0, 255, 0, 128]));
    writeFileSync(path.join(folder, 'text'), 'some text\n');
  });

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('is binary for a binary extension', () => {
    expect(isBinary('image.png')).toBe(true);
  });

  it('is not binary for a text extension, whatever its contents', () => {
    expect(isBinary('file.txt', Buffer.from([0, 1, 2, 3, 0, 255]))).toBe(false);
  });

  it('reads a file without a known extension on disk', () => {
    expect(isBinary(path.join(folder, 'binary'))).toBe(true);
    expect(isBinary(path.join(folder, 'text'))).toBe(false);
  });

  it('reads the given contents of a file without a known extension', () => {
    expect(isBinary('unknown.foo', Buffer.from([0, 1, 2, 3, 0, 255, 0, 128]))).toBe(true);
    expect(isBinary('unknown.foo', 'some text')).toBe(false);
    expect(isBinary('unknown.foo', null)).toBe(false);
  });
});
