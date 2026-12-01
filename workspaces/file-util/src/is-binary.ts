import { existsSync } from 'node:fs';
import path from 'node:path';
import binaryExtensions from 'binary-extensions';
import { isBinaryFileSync } from 'isbinaryfile';
import textExtensions from 'text-extensions';

/**
 * Whether a file is binary: by its extension (or its name, without one) when it is a known binary or text one, else by
 * the given contents, then by the contents of the file on disk, which is not read when the given contents are binary.
 * @param filePath - path of the file
 * @param contents - contents of the file, like the new contents of a file not written yet
 */
export const isBinary = (filePath: string, contents?: Buffer | string | null): boolean => {
  const extension = path.extname(filePath).replace(/^\./, '') || path.basename(filePath);
  if (binaryExtensions.includes(extension)) {
    return true;
  }

  if (textExtensions.includes(extension)) {
    return false;
  }

  return (
    (contents !== undefined && contents !== null && isBinaryFileSync(Buffer.isBuffer(contents) ? contents : Buffer.from(contents))) ||
    (existsSync(filePath) && isBinaryFileSync(filePath))
  );
};
