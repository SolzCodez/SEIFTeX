import { readdir, readFile, writeFile } from "node:fs/promises";
import { Script, runInNewContext } from "node:vm";

const sourceDirectory = new URL("../snippets/source/", import.meta.url);
const outputFile = new URL("../snippets/latex.hsnips", import.meta.url);

// The files in the source which need to be compiled together into the latex.hsnips file.
const files = [
    "globals.hsnips",
    "environments.hsnips",
    "basics.hsnips",
    "fractions.hsnips",
    "derivatives.hsnips",
    "calculus.hsnips",
    "vectors.hsnips",
    "matrices.hsnips",
    "greek.hsnips",
    "logic.hsnips",
    "relations.hsnips",
    "sets.hsnips",
    "functions.hsnips"
];

const sourceFiles = (await readdir(sourceDirectory)).filter(file => file.endsWith(".hsnips"));
const missingFiles = sourceFiles.filter(file => !files.includes(file));
if (missingFiles.length > 0) {
    throw new Error(`Unregistered snippet source file(s): ${missingFiles.join(", ")}`);
}

const sections = [];
const globals = [];
const snippets = new Map();

for (const file of files) {
    const content = (await readFile(new URL(file, sourceDirectory), "utf8")).trim();
    const starts = (content.match(/^snippet /gm) || []).length;
    const ends = (content.match(/^endsnippet[ \t]*\r?$/gm) || []).length;
    if (starts !== ends) {
        throw new Error(`${file}: mismatched snippet blocks`);
    }

    // Validate global blocks
    for (const match of content.matchAll(/^global[ \t]*\r?\n([\s\S]*?)^endglobal[ \t]*\r?$/gm)) {
        new Script(match[1], { filename: file });
        globals.push(match[1]);
    }

    // Validate inline code blocks
    for (const match of content.matchAll(/``([\s\S]*?)``/g)) {
        new Script(match[1], { filename: file });
    }

    // Parse snippets with their preceding context and priority
    const lines = content.split(/\r?\n/);
    let activeContext = null;
    let activePriority = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();

        if (line.startsWith("context ")) {
            activeContext = line.slice("context ".length).trim();

            // Verify valid JavaScript
            new Script(`(${activeContext})`, { filename: file, lineOffset: i });
        } else if (line.startsWith("priority ")) {
            activePriority = Number(line.slice("priority ".length).trim()) || 0;
        } else {
            const match = line.match(/^snippet (`[^`]+`|\S+) "/);
            if (match) {
                const trigger = match[1];
                const lineNumber = i + 1;

                // Validate regex trigger
                if (trigger.startsWith("`")) {
                    new RegExp(trigger.slice(1, -1));
                }

                // Scope for trigger and context
                const contextKey = activeContext ?? "global";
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
                    priority: activePriority
                });

                // HyperSnips resets context and priority after each snippet header.
                activeContext = null;
                activePriority = 0;
            }
        }
    }

    // Show which file the content was being pulled from in the hsnips sources.
    sections.push(`# Source: ${file}\n\n${content}`);
}

if (globals.length !== 1) {
    throw new Error(`Expected one global block, found ${globals.length}`);
}
new Script(globals.join("\n"), { filename: "combined-globals" });

// Execute every context filter against the global block to catch missing helpers.
const contextEntries = [];
for (const snippet of snippets.values()) {
    if (snippet.context !== "global") {
        contextEntries.push(
            `{ label: ${JSON.stringify(`${snippet.file}:${snippet.line}`)}, fn: (context) => (${snippet.context}) }`
        );
    }
}
const contextValidators = runInNewContext(
    `${globals.join("\n")}\n[${contextEntries.join(",\n")}]`,
    {},
    { filename: "combined-contexts" }
);
for (const entry of contextValidators) {
    try {
        entry.fn({ scopes: ["text.tex.latex"] });
        entry.fn({ scopes: ["text.tex.latex", "meta.math.block.latex"] });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`${entry.label}: context filter failed: ${detail}`);
    }
}

const header = "# Generated file. Do not edit directly.\n"
    + "# Edit snippets/source/ and run npm run build:snippets.";

// Write file
await writeFile(outputFile, header + "\n\n" + sections.join("\n\n") + "\n", "utf8");

// Log to the user that the snippets built
console.log(`Built latex.hsnips: ${files.length} files, ${snippets.size} snippets.`);