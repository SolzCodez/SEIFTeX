import { readdir, readFile, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  collectGlobalBlocks,
  collectInterpolationBlocks,
  formatErrorMessage,
  validateScriptBlock,
} from './snippet-utils.mjs';

const sourceDirectory = new URL('../snippets/source/', import.meta.url);
const outputFile = new URL('../snippets/latex.hsnips', import.meta.url);

// Explicit concatenation order: `globals.hsnips` must appear first so HyperSnips
// loads shared helpers before any snippet interpolations or context filters run.
const files = [
  'globals.hsnips',
  'environments.hsnips',
  'basics.hsnips',
  'fractions.hsnips',
  'derivatives.hsnips',
  'calculus.hsnips',
  'vectors.hsnips',
  'matrices.hsnips',
  'greek.hsnips',
  'logic.hsnips',
  'relations.hsnips',
  'sets.hsnips',
  'functions.hsnips',
];

function validateBlockBalance(file, content) {
  const starts = (content.match(/^snippet /gm) || []).length;
  const ends = (content.match(/^endsnippet[ \t]*\r?$/gm) || []).length;
  if (starts !== ends) {
    throw new Error(`${file}: mismatched snippet blocks`);
  }
}

function parseSnippets(file, content, snippets) {
  const lines = content.split(/\r?\n/);
  let activeContext = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (line.startsWith('context ')) {
      activeContext = line.slice('context '.length).trim();
      // Wrap in parentheses because `context` takes a JS expression, not a statement.
      validateScriptBlock(`(${activeContext})`, file, i + 1);
      continue;
    }

    if (line.startsWith('priority ')) {
      continue;
    }

    const match = line.match(/^snippet (`[^`]+`|\S+) "/);
    if (!match) {
      continue;
    }

    const trigger = match[1];
    const lineNumber = i + 1;

    // Backtick-delimited triggers are JavaScript regexes in HyperSnips.
    if (trigger.startsWith('`')) {
      new RegExp(trigger.slice(1, -1));
    }

    // Same trigger is valid in distinct contexts (e.g., math vs. prose),
    // but duplicate trigger+context pairs create ambiguous expansions.
    const contextKey = activeContext ?? 'global';
    const snippetKey = `${trigger}@@${contextKey}`;

    if (snippets.has(snippetKey)) {
      const prev = snippets.get(snippetKey);
      throw new Error(
        `${file}:${lineNumber}: duplicate trigger '${trigger}' with identical context '${contextKey}'. ` +
          `Already defined in ${prev.file}:${prev.line}`
      );
    }

    snippets.set(snippetKey, {
      file,
      line: lineNumber,
      trigger,
      context: contextKey,
    });

    // HyperSnips applies `context` only to the immediately following snippet.
    activeContext = null;
  }
}

// Run every `context` expression against sample prose/math scopes in an isolated VM
// so missing helper names or typos fail the build instead of failing silently at runtime.
function validateContextFilters(combinedGlobals, snippets) {
  const contextEntries = [];
  for (const snippet of snippets.values()) {
    if (snippet.context !== 'global') {
      contextEntries.push(
        `{ label: ${JSON.stringify(`${snippet.file}:${snippet.line}`)}, fn: (context) => (${snippet.context}) }`
      );
    }
  }

  const contextValidators = runInNewContext(
    `${combinedGlobals}\n[${contextEntries.join(',\n')}]`,
    {},
    { filename: 'combined-contexts' }
  );

  for (const entry of contextValidators) {
    try {
      entry.fn({ scopes: ['text.tex.latex'] });
      entry.fn({ scopes: ['text.tex.latex', 'meta.math.block.latex'] });
    } catch (error) {
      throw new Error(`${entry.label}: context filter failed: ${formatErrorMessage(error)}`);
    }
  }
}

// Fail fast if a new `.hsnips` file was added to `snippets/source/` without being listed in `files`.
const sourceFiles = (await readdir(sourceDirectory)).filter((file) => file.endsWith('.hsnips'));
const missingFiles = sourceFiles.filter((file) => !files.includes(file));
if (missingFiles.length > 0) {
  throw new Error(`Unregistered snippet source file(s): ${missingFiles.join(', ')}`);
}

const sections = [];
const globals = [];
const snippets = new Map();

for (const file of files) {
  const content = (await readFile(new URL(file, sourceDirectory), 'utf8')).trim();
  validateBlockBalance(file, content);

  for (const block of collectGlobalBlocks(content)) {
    validateScriptBlock(block.code, file, block.line);
    globals.push(block.code);
  }

  for (const block of collectInterpolationBlocks(content)) {
    validateScriptBlock(block.code, file, block.line);
  }

  parseSnippets(file, content, snippets);

  // Show which file the content was being pulled from in the hsnips sources.
  sections.push(`# Source: ${file}\n\n${content}`);
}

if (globals.length !== 1) {
  throw new Error(`Expected one global block, found ${globals.length}`);
}

const combinedGlobals = globals.join('\n');
validateScriptBlock(combinedGlobals, 'combined-globals');
validateContextFilters(combinedGlobals, snippets);

const header =
  '# Generated file. Do not edit directly.\n' +
  '# Edit snippets/source/ and run npm run build:snippets.';

await writeFile(outputFile, `${header}\n\n${sections.join('\n\n')}\n`, 'utf8');
console.log(`Built latex.hsnips: ${files.length} files, ${snippets.size} snippets.`);
