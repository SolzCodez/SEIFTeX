import { Script } from 'node:vm';

const GLOBAL_BLOCK_PATTERN = /^global[ \t]*\r?\n([\s\S]*?)^endglobal[ \t]*\r?$/gm;
const INTERPOLATION_PATTERN = /``([\s\S]*?)``/g;

// Counts `\n` so line numbers align accurately for both LF and CRLF files.
function lineNumberAt(content, index) {
  return content.slice(0, index).split('\n').length;
}

export function collectGlobalBlocks(content) {
  const blocks = [];
  for (const match of content.matchAll(GLOBAL_BLOCK_PATTERN)) {
    // Advance past the `global` header line so `line` points to the first line of JS code.
    const start = match.index + match[0].indexOf('\n') + 1;
    blocks.push({ code: match[1], line: lineNumberAt(content, start) });
  }
  return blocks;
}

export function collectInterpolationBlocks(content) {
  const blocks = [];
  for (const match of content.matchAll(INTERPOLATION_PATTERN)) {
    blocks.push({ code: match[1], line: lineNumberAt(content, match.index) });
  }
  return blocks;
}

// Parse JS with `lineOffset` so syntax errors report lines relative to the `.hsnips` file.
export function validateScriptBlock(code, filename, line = 1) {
  new Script(code, {
    filename,
    lineOffset: line - 1,
  });
}

export function formatErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
