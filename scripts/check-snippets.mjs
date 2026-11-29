// Validates JavaScript syntax inside all `.hsnips` source files and reports
// every error found (unlike `build-snippets.mjs`, which fails on the first error).
import { readdir, readFile } from 'node:fs/promises';
import {
  collectGlobalBlocks,
  collectInterpolationBlocks,
  validateScriptBlock,
} from './snippet-utils.mjs';

const directory = new URL('../snippets/source/', import.meta.url);
const files = (await readdir(directory))
  .filter((file) => file.endsWith('.hsnips'))
  .sort();

let errors = 0;

function check(code, file, line) {
  try {
    validateScriptBlock(code, file, line);
  } catch (error) {
    errors++;
    console.error(`\nJavaScript error in ${file}, near line ${line}:`);
    console.error(error.stack);
  }
}

for (const file of files) {
  const content = await readFile(new URL(file, directory), 'utf8');

  for (const block of collectGlobalBlocks(content)) {
    check(block.code, file, block.line);
  }

  for (const block of collectInterpolationBlocks(content)) {
    check(block.code, file, block.line);
  }
}

if (errors > 0) {
  console.error(`\nFound ${errors} JavaScript syntax error(s).`);
  process.exitCode = 1;
} else {
  console.log('Source JavaScript syntax checks passed.');
}
