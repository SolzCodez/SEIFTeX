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
exports.activate = activate;
exports.deactivate = deactivate;
const path = __importStar(require("node:path"));
const vscode = __importStar(require("vscode"));
const compiler_1 = require("./compiler");
const SNIPPETS_DISMISSED_KEY = 'seiftex.snippetsPromptDismissed';
async function activate(context) {
    // Registers the compile command, status bar button, and diagnostics.
    (0, compiler_1.registerCompiler)(context);
    // Registers the LaTeX Conceal toggle integration.
    registerConcealIntegration(context);
    // Allow manual setup from the Command Palette.
    context.subscriptions.push(vscode.commands.registerCommand('seiftex.setupSnippets', async () => {
        try {
            await setupSnippets(context, true);
        }
        catch (error) {
            reportSetupError(error);
        }
    }));
    try {
        await setupSnippets(context, false);
    }
    catch (error) {
        reportSetupError(error);
    }
}
function resolveConfigTarget(config, key) {
    const inspected = config.inspect(key);
    if (inspected?.workspaceFolderValue !== undefined) {
        return vscode.ConfigurationTarget.WorkspaceFolder;
    }
    if (inspected?.workspaceValue !== undefined) {
        return vscode.ConfigurationTarget.Workspace;
    }
    return vscode.ConfigurationTarget.Global;
}
function registerConcealIntegration(context) {
    let syncingConceal = false;
    const syncConcealSetting = async (enabled) => {
        const concealExt = vscode.extensions.getExtension('dragoemon.latex-conceal');
        // Ensure the dependency extension is installed and active.
        if (!concealExt) {
            void vscode.window.showErrorMessage('LaTeX Conceal (dragoemon.latex-conceal) is not installed or is disabled.');
            return;
        }
        if (!concealExt.isActive) {
            await concealExt.activate();
        }
        const latexConcealConfig = vscode.workspace.getConfiguration('latex-conceal');
        if (latexConcealConfig.get('enable', true) === enabled) {
            return;
        }
        const target = resolveConfigTarget(latexConcealConfig, 'enable');
        await latexConcealConfig.update('enable', enabled, target);
    };
    // Toggle LaTeX Conceal via the Command Palette and keep settings in sync.
    context.subscriptions.push(vscode.commands.registerCommand('seiftex.toggleConceal', async () => {
        try {
            const seiftexConceal = vscode.workspace.getConfiguration('seiftex.conceal');
            const latexConceal = vscode.workspace.getConfiguration('latex-conceal');
            const nextEnabled = !latexConceal.get('enable', true);
            const target = resolveConfigTarget(seiftexConceal, 'enable');
            syncingConceal = true;
            try {
                await seiftexConceal.update('enable', nextEnabled, target);
                await syncConcealSetting(nextEnabled);
            }
            finally {
                syncingConceal = false;
            }
            void vscode.window.showInformationMessage(`SEIFTeX: LaTeX Conceal ${nextEnabled ? 'enabled' : 'disabled'}.`);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            void vscode.window.showErrorMessage(`SEIFTeX conceal toggle failed: ${message}`);
        }
    }), 
    // Sync changes made directly to `seiftex.conceal.enable` in Settings.
    vscode.workspace.onDidChangeConfiguration((event) => {
        if (syncingConceal || !event.affectsConfiguration('seiftex.conceal.enable')) {
            return;
        }
        const enabled = vscode.workspace
            .getConfiguration('seiftex.conceal')
            .get('enable', true);
        void syncConcealSetting(enabled);
    }));
}
function reportSetupError(error) {
    console.error('SEIFTeX snippet setup/reload failed:', error);
    const message = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage(`SEIFTeX snippet setup: ${message}`);
}
function pathsMatch(a, b) {
    if (!a || a.trim().length === 0) {
        return false;
    }
    const resolvedA = path.resolve(a);
    const resolvedB = path.resolve(b);
    if (process.platform === 'win32') {
        return resolvedA.toLowerCase() === resolvedB.toLowerCase();
    }
    return resolvedA === resolvedB;
}
async function setupSnippets(context, forcePrompt) {
    const source = vscode.Uri.joinPath(context.extensionUri, 'snippets', 'latex.hsnips');
    const targetDir = vscode.Uri.joinPath(context.globalStorageUri, 'hsnips');
    const destination = vscode.Uri.joinPath(targetDir, 'latex.hsnips');
    // Keep the bundled snippet file in SEIFTeX storage up to date.
    const contents = await vscode.workspace.fs.readFile(source);
    await vscode.workspace.fs.createDirectory(targetDir);
    await vscode.workspace.fs.writeFile(destination, contents);
    const hsnipsConfig = vscode.workspace.getConfiguration('hsnips');
    const inspected = hsnipsConfig.inspect('hsnipsPath');
    const effectivePath = hsnipsConfig.get('hsnipsPath');
    if (pathsMatch(effectivePath, targetDir.fsPath)) {
        await reloadHyperSnips();
        if (forcePrompt) {
            void vscode.window.showInformationMessage('SEIFTeX snippets reloaded.');
        }
        return;
    }
    const workspaceOverride = inspected?.workspaceFolderValue ?? inspected?.workspaceValue;
    // Don't block extension activation waiting on a notification toast.
    const promptTask = promptAndEnableSnippets(context, hsnipsConfig, targetDir.fsPath, effectivePath, workspaceOverride, forcePrompt);
    if (forcePrompt) {
        await promptTask;
    }
    else {
        void promptTask.catch(reportSetupError);
    }
}
async function promptAndEnableSnippets(context, hsnipsConfig, targetPath, effectivePath, workspaceOverride, forcePrompt) {
    const isDismissed = context.globalState.get(SNIPPETS_DISMISSED_KEY, false);
    if (isDismissed && !forcePrompt) {
        return;
    }
    const promptMessage = effectivePath
        ? `SEIFTeX snippets are ready. Point HyperSnips to SEIFTeX's directory? (Current path: ${effectivePath})`
        : 'SEIFTeX includes high-speed LaTeX math snippets for HyperSnips. Would you like to enable them?';
    const choice = await vscode.window.showInformationMessage(promptMessage, 'Enable SEIFTeX Snippets', "Don't Ask Again");
    if (choice === 'Enable SEIFTeX Snippets') {
        await context.globalState.update(SNIPPETS_DISMISSED_KEY, false);
        await hsnipsConfig.update('hsnipsPath', targetPath, vscode.ConfigurationTarget.Global);
        if (workspaceOverride && !pathsMatch(workspaceOverride, targetPath)) {
            void vscode.window.showWarningMessage(`SEIFTeX updated your global HyperSnips path, but a workspace setting ("${workspaceOverride}") overrides it. Remove "hsnips.hsnipsPath" from your workspace settings to use SEIFTeX snippets here.`);
            return;
        }
        await reloadHyperSnips();
        void vscode.window.showInformationMessage('SEIFTeX snippets enabled!');
    }
    else if (choice === "Don't Ask Again") {
        await context.globalState.update(SNIPPETS_DISMISSED_KEY, true);
    }
}
async function reloadHyperSnips() {
    const hsnips = vscode.extensions.getExtension('draivin.hsnips');
    if (!hsnips) {
        throw new Error('HyperSnips (draivin.hsnips) is not installed or is disabled.');
    }
    if (!hsnips.isActive) {
        await hsnips.activate();
    }
    await vscode.commands.executeCommand('hsnips.reloadSnippets');
}
function deactivate() { }
//# sourceMappingURL=extension.js.map