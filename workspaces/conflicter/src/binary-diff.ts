import fs from 'node:fs';
import { Buffer } from 'node:buffer';
import Table from 'cli-table';
import dateFormat from 'dateformat';
import prettyBytes from 'pretty-bytes';

const binaryDiff = (existingFilePath: string, newFileContents?: Buffer) => {
  const existingStat = fs.statSync(existingFilePath);
  const table = new Table({
    head: ['', 'Existing', 'Replacement', 'Diff'],
  });

  let sizeDiff;

  newFileContents ||= Buffer.from([]);

  sizeDiff = existingStat.size > newFileContents.length ? '-' : '+';

  sizeDiff += prettyBytes(Math.abs(existingStat.size - newFileContents.length));

  table.push(
    ['Size', prettyBytes(existingStat.size), prettyBytes(newFileContents.length), sizeDiff],
    ['Last modified', (dateFormat as any)(existingStat.mtime), '', ''],
  );

  return table.toString();
};

export { binaryDiff };
