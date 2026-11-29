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
const vscode = __importStar(require("vscode"));
const path = __importStar(require("node:path"));
const fs = __importStar(require("node:fs/promises"));
const node_child_process_1 = require("node:child_process");
const node_util_1 = require("node:util");
const execFileAsync = (0, node_util_1.promisify)(node_child_process_1.execFile);
function registerCompiler(context) {
    const output = vscode.window.createOutputChannel('SEIFTeX Compiler');
    const diagnostics = vscode.languages.createDiagnosticCollection('seiftex');
    // Status Bar Shortcut
    const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    statusBar.command = 'seiftex.compile';
    statusBar.text = '$(play) TeX Compile';
    statusBar.tooltip = 'Compile current LaTeX document with Tectonic (SEIFTeX)';
    function updateStatusBar(editor) {
        if (editor &&
            (editor.document.languageId === 'latex' ||
                editor.document.uri.fsPath.toLowerCase().endsWith('.tex'))) {
            statusBar.show();
        }
        else {
            statusBar.hide();
        }
    }
    updateStatusBar(vscode.window.activeTextEditor);
    vscode.window.onDidChangeActiveTextEditor(updateStatusBar, null, context.subscriptions);
    let compiling = false;
    async function resolveCompilerExecutable() {
        const config = vscode.workspace.getConfiguration('seiftex');
        const customPath = config.get('compilerPath');
        // 1. Check user-defined path setting
        if (customPath && customPath.trim().length > 0) {
            await fs.access(customPath);
            return customPath;
        }
        // 2. Check bundled Windows x64 binary
        if (process.platform === 'win32' && process.arch === 'x64') {
            const bundled = vscode.Uri.joinPath(context.extensionUri, 'bin', 'win32-x64', 'tectonic.exe').fsPath;
            try {
                await fs.access(bundled);
                return bundled;
            }
            catch {
                // Fall through to system PATH check if bundled binary is missing
            }
        }
        // 3. Fall back to system PATH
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
    function findTargetDocument() {
        // Check active text editor first
        const active = vscode.window.activeTextEditor;
        if (active && active.document.uri.scheme === 'file' && active.document.uri.fsPath.toLowerCase().endsWith('.tex')) {
            return active.document;
        }
        // Fall back to any open visible .tex editor (e.g. if focus is on terminal or preview panel)
        for (const editor of vscode.window.visibleTextEditors) {
            if (editor.document.uri.scheme === 'file' && editor.document.uri.fsPath.toLowerCase().endsWith('.tex')) {
                return editor.document;
            }
        }
        return undefined;
    }
    function parseTectonicDiagnostics(rawLog, targetDoc) {
        const diags = [];
        const lines = rawLog.split(/\r?\n/);
        const errorRegex = /^error:(?:\s+(.+?):(\d+)(?::(\d+))?)?\s+(.*)$/;
        for (const line of lines) {
            const match = line.match(errorRegex);
            if (match) {
                const lineNum = match[2] ? Math.max(0, parseInt(match[2], 10) - 1) : 0;
                const colNum = match[3] ? Math.max(0, parseInt(match[3], 10) - 1) : 0;
                const message = match[4] || line;
                const range = new vscode.Range(lineNum, colNum, lineNum, colNum + 50);
                diags.push(new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Error));
            }
        }
        diagnostics.set(targetDoc.uri, diags);
    }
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
            if (document.isDirty) {
                const saved = await document.save();
                if (!saved) {
                    throw new Error('The document could not be saved.');
                }
            }
            const executable = await resolveCompilerExecutable();
            const source = document.uri.fsPath;
            const directory = path.dirname(source);
            const buildDirectory = path.join(directory, '.texbuild');
            await fs.mkdir(buildDirectory, { recursive: true });
            const pdfPath = path.join(buildDirectory, path.basename(source, path.extname(source)) + '.pdf');
            output.clear();
            output.appendLine(`Compiler: ${executable}`);
            output.appendLine(`Source: ${source}`);
            output.appendLine(`Working directory: ${directory}`);
            output.appendLine(`Output directory: ${buildDirectory}`);
            output.appendLine('');
            let capturedOutput = '';
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: 'SEIFTeX: Compiling LaTeX',
                cancellable: true
            }, async (progress, token) => {
                const abortController = new AbortController();
                token.onCancellationRequested(() => {
                    abortController.abort();
                    output.appendLine('\nCompilation cancelled by user.');
                });
                try {
                    const result = await execFileAsync(executable, [
                        '-X',
                        'compile',
                        '--untrusted',
                        '--keep-logs',
                        '--synctex',
                        '--outdir',
                        buildDirectory,
                        source
                    ], {
                        signal: abortController.signal,
                        cwd: directory,
                        windowsHide: true,
                        timeout: 300_000,
                        maxBuffer: 10 * 1024 * 1024
                    });
                    capturedOutput = (result.stdout ?? '') + (result.stderr ?? '');
                    output.append(capturedOutput);
                }
                catch (err) {
                    if (err?.name === 'AbortError' || token.isCancellationRequested) {
                        throw new Error('Compilation cancelled.');
                    }
                    capturedOutput = (err?.stdout ?? '') + (err?.stderr ?? '');
                    output.append(capturedOutput);
                    throw err;
                }
            });
            await fs.access(pdfPath);
            output.appendLine(`\nBuild succeeded: ${pdfPath}`);
            const action = await vscode.window.showInformationMessage('SEIFTeX: Compilation succeeded.', 'Open PDF', 'Show in Folder');
            if (action === 'Open PDF') {
                await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(pdfPath));
            }
            else if (action === 'Show in Folder') {
                await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(pdfPath));
            }
        }
        catch (error) {
            if (error?.message === 'Compilation cancelled.') {
                void vscode.window.showInformationMessage('SEIFTeX: Compilation cancelled.');
                return;
            }
            output.appendLine(`\nBuild failed.`);
            output.show(true);
            if (document) {
                const rawLog = `${error?.stdout ?? ''}\n${error?.stderr ?? ''}`;
                parseTectonicDiagnostics(rawLog, document);
            }
            void vscode.window.showErrorMessage('SEIFTeX compilation failed. Check the Problems tab or SEIFTeX Compiler output.');
        }
        finally {
            compiling = false;
        }
    }
    context.subscriptions.push(output, diagnostics, statusBar, vscode.commands.registerCommand('seiftex.compile', compileActiveDocument));
}
//# sourceMappingURL=compiler.js.map