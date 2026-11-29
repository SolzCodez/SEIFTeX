"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerCompiler = registerCompiler;
const node_child_process_1 = require("node:child_process");
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const node_util_1 = require("node:util");
const vscode = __importStar(require("vscode"));
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
const COMPILE_TIMEOUT_MS = 300_000;
const COMPILE_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
// Tectonic only reports a start line/column, so highlight a fixed span for visibility.
const DIAGNOSTIC_DEFAULT_SPAN = 50;
// Matches `error: file:line[:col] message` as well as locationless `error: message` lines.
const TECTONIC_ERROR_PATTERN = /^error:(?:\s+(.+?):(\d+)(?::(\d+))?)?\s+(.*)$/;
class CompilationCancelledError extends Error {
    constructor() {
        super('Compilation cancelled.');
    }
}
function isExecError(error) {
    return error instanceof Error && ('stdout' in error || 'stderr' in error);
}
function combineOutput(stdout, stderr) {
    return `${stdout ?? ''}${stderr ?? ''}`;
}
function isTexPath(uri) {
    return uri.fsPath.toLowerCase().endsWith('.tex');
}
// Status bar stays visible for unsaved/untitled LaTeX editors too.
function isTexEditor(editor) {
    return Boolean(editor && (editor.document.languageId === 'latex' || isTexPath(editor.document.uri)));
}
// Tectonic requires an on-disk `file:` URI, not an untitled or virtual document.
function isTexFileDocument(document) {
    return document.uri.scheme === 'file' && isTexPath(document.uri);
}
function findTargetDocument() {
    // Check the active editor first, then fall back to any visible .tex editor
    // (e.g. when focus is on a terminal or PDF preview).
    const candidates = [
        vscode.window.activeTextEditor,
        ...vscode.window.visibleTextEditors,
    ];
    for (const editor of candidates) {
        if (editor && isTexFileDocument(editor.document)) {
            return editor.document;
        }
    }
    return undefined;
}
async function resolveCompilerExecutable(extensionUri) {
    const config = vscode.workspace.getConfiguration('seiftex');
    const customPath = config.get('compilerPath');
    // 1. Check user-defined path setting
    if (customPath && customPath.trim().length > 0) {
        await fs.access(customPath);
        return customPath;
    }
    // 2. Check bundled Windows x64 binary
    if (process.platform === 'win32' && process.arch === 'x64') {
        const bundled = vscode.Uri.joinPath(extensionUri, 'bin', 'win32-x64', 'tectonic.exe').fsPath;
        try {
            await fs.access(bundled);
            return bundled;
        }
        catch {
            // Fall through to system PATH check if bundled binary is missing
        }
    }
    // 3. Fall back to system PATH (`where` may return multiple lines on Windows; take the first)
    const lookupCmd = process.platform === 'win32' ? 'where' : 'which';
    try {
        const { stdout } = await execFileAsync(lookupCmd, ['tectonic']);
        const systemPath = stdout.trim().split(/\r?\n/)[0];
        if (systemPath) {
            return systemPath;
        }
    }
    catch {
        // Not found on PATH
    }
    throw new Error('Tectonic compiler could not be found. Please install Tectonic or configure "seiftex.compilerPath" in Settings.');
}
function parseTectonicDiagnostics(rawLog) {
    const diags = [];
    for (const line of rawLog.split(/\r?\n/)) {
        const match = line.match(TECTONIC_ERROR_PATTERN);
        if (!match) {
            continue;
        }
        // Tectonic reports 1-based lines/columns; VS Code Ranges are 0-based.
        const lineNum = match[2] ? Math.max(0, parseInt(match[2], 10) - 1) : 0;
        const colNum = match[3] ? Math.max(0, parseInt(match[3], 10) - 1) : 0;
        const message = match[4] || line;
        const range = new vscode.Range(lineNum, colNum, lineNum, colNum + DIAGNOSTIC_DEFAULT_SPAN);
        diags.push(new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Error));
    }
    return diags;
}
async function runTectonicCompile(executable, source, buildDirectory, output) {
    const directory = path.dirname(source);
    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: 'SEIFTeX: Compiling LaTeX',
        cancellable: true,
    }, async (_progress, token) => {
        const abortController = new AbortController();
        const cancelListener = token.onCancellationRequested(() => {
            abortController.abort();
            output.appendLine('\nCompilation cancelled by user.');
        });
        try {
            // `--untrusted` disables shell-escape (`-Z shell-escape`) even in trusted workspaces;
            // `--outdir` isolates auxiliary build files inside `.texbuild`.
            const result = await execFileAsync(executable, [
                '-X',
                'compile',
                '--untrusted',
                '--keep-logs',
                '--synctex',
                '--outdir',
                buildDirectory,
                source,
            ], {
                signal: abortController.signal,
                cwd: directory,
                windowsHide: true,
                timeout: COMPILE_TIMEOUT_MS,
                maxBuffer: COMPILE_MAX_BUFFER_BYTES,
            });
            output.append(combineOutput(result.stdout, result.stderr));
        }
        catch (error) {
            if ((error instanceof Error && error.name === 'AbortError') || token.isCancellationRequested) {
                throw new CompilationCancelledError();
            }
            if (isExecError(error)) {
                output.append(combineOutput(error.stdout, error.stderr));
            }
            throw error;
        }
        finally {
            cancelListener.dispose();
        }
    });
}
async function presentBuildSuccess(pdfPath) {
    const action = await vscode.window.showInformationMessage('SEIFTeX: Compilation succeeded.', 'Open PDF', 'Show in Folder');
    if (action === 'Open PDF') {
        await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(pdfPath));
    }
    else if (action === 'Show in Folder') {
        await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(pdfPath));
    }
}
function registerCompiler(context) {
    const output = vscode.window.createOutputChannel('SEIFTeX Compiler');
    const diagnostics = vscode.languages.createDiagnosticCollection('seiftex');
    // Status Bar Shortcut
    const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    statusBar.command = 'seiftex.compile';
    statusBar.text = '$(play) TeX Compile';
    statusBar.tooltip = 'Compile current LaTeX document with Tectonic (SEIFTeX)';
    const updateStatusBar = (editor) => {
        if (isTexEditor(editor)) {
            statusBar.show();
        }
        else {
            statusBar.hide();
        }
    };
    updateStatusBar(vscode.window.activeTextEditor);
    vscode.window.onDidChangeActiveTextEditor(updateStatusBar, null, context.subscriptions);
    // Prevents overlapping builds from racing on the same `.texbuild` output directory.
    let compiling = false;
    async function compileActiveDocument() {
        if (!vscode.workspace.isTrusted) {
            void vscode.window.showWarningMessage('Trust this workspace before compiling LaTeX.');
            return;
        }
        const document = findTargetDocument();
        if (!document) {
            void vscode.window.showWarningMessage('Open a saved .tex file first.');
            return;
        }
        if (compiling) {
            void vscode.window.showInformationMessage('SEIFTeX is already compiling a document.');
            return;
        }
        compiling = true;
        diagnostics.delete(document.uri);
        try {
            // Flush unsaved edits to disk since Tectonic reads directly from the file system.
            if (document.isDirty && !(await document.save())) {
                throw new Error('The document could not be saved.');
            }
            const executable = await resolveCompilerExecutable(context.extensionUri);
            const source = document.uri.fsPath;
            const directory = path.dirname(source);
            const buildDirectory = path.join(directory, '.texbuild');
            await fs.mkdir(buildDirectory, { recursive: true });
            const pdfPath = path.join(buildDirectory, `${path.basename(source, path.extname(source))}.pdf`);
            output.clear();
            output.appendLine(`Compiler: ${executable}`);
            output.appendLine(`Source: ${source}`);
            output.appendLine(`Working directory: ${directory}`);
            output.appendLine(`Output directory: ${buildDirectory}`);
            output.appendLine('');
            await runTectonicCompile(executable, source, buildDirectory, output);
            await fs.access(pdfPath);
            output.appendLine(`\nBuild succeeded: ${pdfPath}`);
            await presentBuildSuccess(pdfPath);
        }
        catch (error) {
            if (error instanceof CompilationCancelledError) {
                void vscode.window.showInformationMessage('SEIFTeX: Compilation cancelled.');
                return;
            }
            output.appendLine('\nBuild failed.');
            output.show(true);
            const rawLog = isExecError(error) ? `${error.stdout ?? ''}\n${error.stderr ?? ''}` : '';
            diagnostics.set(document.uri, parseTectonicDiagnostics(rawLog));
            void vscode.window.showErrorMessage('SEIFTeX compilation failed. Check the Problems tab or SEIFTeX Compiler output.');
        }
        finally {
            compiling = false;
        }
    }
    context.subscriptions.push(output, diagnostics, statusBar, vscode.commands.registerCommand('seiftex.compile', compileActiveDocument));
}
//# sourceMappingURL=compiler.js.map