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
// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
const vscode = __importStar(require("vscode"));
// Our own compiler module, located beside extension.ts.
const compiler_1 = require("./compiler");
// Key call values
const SNIPPETS_DISMISSED_KEY = 'seiftex.snippetsPromptDismissed';
const SNIPPETS_VERSION_KEY = 'seiftex.snippetsVersion';
const CURRENT_SNIPPETS_VERSION = '0.0.1';
// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
async function activate(context) {
    // Registers the compile command and its output channel.
    (0, compiler_1.registerCompiler)(context);
    // Allow manual setup from the Command Palette
    context.subscriptions.push(vscode.commands.registerCommand('seiftex.setupSnippets', async () => {
        await setupSnippets(context, true);
    }));
    try {
        // Attempt to activate the HyperSnips extension and set up the snippets
        await setupSnippets(context, false);
        // If there is an error, simply break and return that snippets could not be activated
    }
    catch (error) {
        console.error("SEIFTeX snippet setup/reload failed:", error);
        const message = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`SEIFTeX snippet setup: ${message}`);
    }
}
// Setup HyperSnips for the extension
async function setupSnippets(context, forcePrompt) {
    const source = vscode.Uri.joinPath(context.extensionUri, 'snippets', 'latex.hsnips');
    const targetDir = vscode.Uri.joinPath(context.globalStorageUri, 'hsnips');
    const destination = vscode.Uri.joinPath(targetDir, 'latex.hsnips');
    // Keep bundled snippet file in SEIFTeX storage up to date
    const contents = await vscode.workspace.fs.readFile(source);
    await vscode.workspace.fs.createDirectory(targetDir);
    await vscode.workspace.fs.writeFile(destination, contents);
    const hsnipsConfig = vscode.workspace.getConfiguration('hsnips');
    const currentPath = hsnipsConfig.get('hsnipsPath');
    if (currentPath === targetDir.fsPath) {
        await reloadHyperSnips();
        return;
    }
    // If user previously dismissed the prompt and this isn't a manual invocation, do nothing
    const isDismissed = context.globalState.get(SNIPPETS_DISMISSED_KEY, false);
    if (isDismissed && !forcePrompt) {
        return;
    }
    const promptMessage = currentPath
        ? `SEIFTeX snippets are ready. Point HyperSnips to SEIFTeX's directory? (Previous path: ${currentPath})`
        : `SEIFTeX includes high-speed LaTeX math snippets for HyperSnips. Would you like to enable them?`;
    const choice = await vscode.window.showInformationMessage(promptMessage, 'Enable SEIFTeX Snippets', "Don't Ask Again");
    if (choice === 'Enable SEIFTeX Snippets') {
        await hsnipsConfig.update('hsnipsPath', targetDir.fsPath, vscode.ConfigurationTarget.Global);
        await reloadHyperSnips();
        void vscode.window.showInformationMessage('SEIFTeX snippets enabled!');
    }
    else if (choice === "Don't Ask Again") {
        await context.globalState.update(SNIPPETS_DISMISSED_KEY, true);
    }
}
async function reloadHyperSnips() {
    try {
        await vscode.commands.executeCommand('hsnips.reloadSnippets');
    }
    catch {
        // HyperSnips may still be initializing; it will pick up snippets on first editor focus
    }
}
function deactivate() { }
//# sourceMappingURL=extension.js.map