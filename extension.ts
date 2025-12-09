import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";

interface Module {
  name: string;
  content: string;
  dependencies: string[];
  originalPath: string;
}

interface ParsedImports {
  imports: Array<{
    path: string;
    type: "default" | "named" | "namespace" | "mixed" | "side-effect";
    name?: string;
    aliases?: string[];
  }>;
  cleanedContent: string;
}

/**
 * 1. Parses imports from script content with full ES6 support
 */
function parseImports(scriptContent: string): ParsedImports {
  const imports: Array<{
    path: string;
    type: "default" | "named" | "namespace" | "mixed" | "side-effect";
    name?: string;
    aliases?: string[];
  }> = [];
  let cleanedContent = scriptContent;

  // Enhanced regex for all import patterns:
  // import defaultExport from "module-name";
  // import { export1 } from "module-name";
  // import { export1 as alias } from "module-name";
  // import * as name from "module-name";
  // import defaultExport, { export1, export2 as alias } from "module-name";
  // import "module-name";
  const importRegex =
    /import\s+(?:(\*\s+as\s+(\w+))|((?:\{[^}]+\})|(?:\w+)|(?:\{[^}]+\}\s*,\s*\w+)|(?:\w+\s*,\s*\{[^}]+\})|(?:\w+\s*,\s*\{[^}]+\}\s*,\s*\w+))\s+from\s+)?(['"]([^'"]+)['"])|import\s+(['"]([^'"]+)['"])\s*;?/g;

  let match;
  while ((match = importRegex.exec(scriptContent)) !== null) {
    const fullMatch = match[0];
    const importPath = match[6] || match[8];

    if (!importPath || !importPath.startsWith(".")) {
      // Skip external imports (node_modules, absolute paths)
      continue;
    }

    // Determine import type
    if (match[2]) {
      // Namespace import: * as name
      imports.push({ path: importPath, type: "namespace", name: match[2] });
    } else if (match[3]) {
      // Check for mixed imports: defaultExport, { named1, named2 as alias }
      if (match[3].includes(",") && match[3].includes("{")) {
        const parts = match[3].split(",").map((s) => s.trim());
        const defaultName = parts.find((p) => !p.startsWith("{"));
        const namedPart = parts.find((p) => p.startsWith("{"));

        const aliases: string[] = [];
        if (namedPart) {
          const namedImports = namedPart
            .replace(/[{}]/g, "")
            .split(",")
            .map((s) => s.trim());
          for (const namedImport of namedImports) {
            if (namedImport.includes(" as ")) {
              aliases.push(namedImport.split(" as ")[1].trim());
            } else {
              aliases.push(namedImport);
            }
          }
        }

        imports.push({
          path: importPath,
          type: "mixed",
          name: defaultName,
          aliases,
        });
      } else if (match[3].startsWith("{")) {
        // Named imports only: { export1, export2 as alias }
        const namedImports = match[3]
          .replace(/[{}]/g, "")
          .split(",")
          .map((s) => s.trim());
        const aliases: string[] = [];
        for (const namedImport of namedImports) {
          if (namedImport.includes(" as ")) {
            aliases.push(namedImport.split(" as ")[1].trim());
          } else {
            aliases.push(namedImport);
          }
        }
        imports.push({ path: importPath, type: "named", aliases });
      } else {
        // Default import only
        imports.push({
          path: importPath,
          type: "default",
          name: match[3].trim(),
        });
      }
    } else {
      // Side-effect import: import "module-name"
      imports.push({ path: importPath, type: "side-effect" });
    }

    // Remove the import statement from cleaned content
    cleanedContent = cleanedContent.replace(fullMatch, "");
  }

  return { imports, cleanedContent: cleanedContent.trim() };
}

/**
 * 2. Reads and resolves imported files with proper dependency handling
 */
async function resolveImports(
  basePath: string,
  imports: Array<{
    path: string;
    type: string;
    name?: string;
    aliases?: string[];
  }>
): Promise<Map<string, Module>> {
  const modules = new Map<string, Module>();
  const processed = new Set<string>();

  // Process all imports
  for (const importObj of imports) {
    await processImport(importObj.path, basePath, modules, processed);
  }

  return modules;
}

async function processImport(
  importPath: string,
  basePath: string,
  modules: Map<string, Module>,
  processed: Set<string>
): Promise<void> {
  if (processed.has(importPath)) return;
  processed.add(importPath);

  const fullPath = path.resolve(basePath, importPath);
  let resolvedPath = fullPath;

  // Handle different file extensions
  const ext = path.extname(fullPath);
  if (!ext) {
    // Try common extensions
    for (const testExt of [".js", ".ts", ".svelte", ".css"]) {
      const testPath = fullPath + testExt;
      if (fs.existsSync(testPath)) {
        resolvedPath = testPath;
        break;
      }
    }
  }

  try {
    let content = fs.readFileSync(resolvedPath, "utf-8");

    // Handle different file types
    if (resolvedPath.endsWith(".css")) {
      // CSS files are just added as-is (will be inlined in style tags)
      content = `// CSS file: ${importPath}\nexport default \`${content.replace(
        /`/g,
        "\\`"
      )}\`;`;
    } else if (resolvedPath.endsWith(".svelte")) {
      // Parse Svelte component and export its parts
      const componentParts = parseSvelteSimple(content);

      // Create a module that exports the component structure
      content = `
// Svelte Component: ${importPath}
const component = {
    script: \`${componentParts.scriptContent.replace(/`/g, "\\`")}\`,
    style: \`${componentParts.styleContent.replace(/`/g, "\\`")}\`,
    html: \`${componentParts.htmlContent.replace(/`/g, "\\`")}\`,
    render: function(targetElement) {
        if (targetElement) {
            targetElement.innerHTML = this.html;
            // Inject component styles
            const styleEl = document.createElement('style');
            styleEl.textContent = this.style;
            document.head.appendChild(styleEl);
            // Execute component script in context
            try {
                const scriptFn = new Function(this.script);
                scriptFn.call(targetElement);
            } catch (e) {
                console.error('[Component Error]', e);
            }
        }
    }
};
export default component;
            `.trim();
    }

    const parsed = parseImports(content);

    // Process ALL nested imports
    if (parsed.imports.length > 0) {
      const nestedBasePath = path.dirname(resolvedPath);
      for (const nestedImport of parsed.imports) {
        await processImport(
          nestedImport.path,
          nestedBasePath,
          modules,
          processed
        );
      }
    }

    const moduleName = path.basename(importPath, path.extname(importPath));
    modules.set(importPath, {
      name: moduleName,
      content: parsed.cleanedContent,
      dependencies: parsed.imports.map((imp) => imp.path),
      originalPath: importPath,
    });
  } catch (error) {
    // Show warning to user about failed import
    vscode.window.showWarningMessage(
      `SPreview: Could not resolve import "${importPath}"`
    );
    console.error(`Failed to resolve import ${importPath}:`, error);
  }
}

/**
 * 3. Transforms ES6 exports to CommonJS format without breaking declarations
 */
function transformExports(content: string): string {
  // Transform ES6 exports to CommonJS using proper regex that preserves values
  let transformed = content;

  // Process in order to avoid conflicts: functions -> classes -> variables -> named exports

  // Handle multi-line function exports with proper brace counting
  const functionMatches = [
    ...transformed.matchAll(/export\s+function\s+(\w+)\s*\([^)]*\)\s*{/g),
  ];
  for (const match of functionMatches.reverse()) {
    const functionName = match[1];
    const startIndex = match.index!;

    let braceCount = 0;
    let endIndex = startIndex + match[0].length - 1;

    for (
      let i = startIndex + match[0].length - 1;
      i < transformed.length;
      i++
    ) {
      if (transformed[i] === "{") braceCount++;
      else if (transformed[i] === "}") braceCount--;

      if (braceCount === 0) {
        endIndex = i;
        break;
      }
    }

    const functionBody = transformed.substring(
      startIndex + match[0].length - 1,
      endIndex + 1
    );
    const replacement = `function ${functionName}${functionBody} module.exports.${functionName} = ${functionName};`;
    transformed =
      transformed.substring(0, startIndex) +
      replacement +
      transformed.substring(endIndex + 1);
  }

  // Handle class exports: export class ClassName {} with proper brace counting
  const classExportMatches = [
    ...transformed.matchAll(/export\s+class\s+(\w+)\s*{[^}]*}/g),
  ];
  for (const match of classExportMatches.reverse()) {
    const className = match[1];
    const startIndex = match.index!;

    let braceCount = 0;
    let endIndex = startIndex + match[0].length - 1;

    for (
      let i = startIndex + match[0].indexOf("{");
      i < transformed.length;
      i++
    ) {
      if (transformed[i] === "{") braceCount++;
      else if (transformed[i] === "}") braceCount--;

      if (braceCount === 0) {
        endIndex = i;
        break;
      }
    }

    const classBody = transformed.substring(
      startIndex + match[0].indexOf("{"),
      endIndex + 1
    );
    const replacement = `class ${className}${classBody} module.exports.${className} = ${className};`;
    transformed =
      transformed.substring(0, startIndex) +
      replacement +
      transformed.substring(endIndex + 1);
  }

  // Handle variable exports (including arrow functions)
  transformed = transformed.replace(
    /export\s+const\s+(\w+)\s*=([^;\n]+)/g,
    (match: string, name: string, value: string) => {
      return `const ${name} =${value}; module.exports.${name} = ${name};`;
    }
  );
  transformed = transformed.replace(
    /export\s+let\s+(\w+)\s*=([^;\n]+)/g,
    (match: string, name: string, value: string) => {
      return `let ${name} =${value}; module.exports.${name} = ${name};`;
    }
  );
  transformed = transformed.replace(
    /export\s+var\s+(\w+)\s*=([^;\n]+)/g,
    (match: string, name: string, value: string) => {
      return `var ${name} =${value}; module.exports.${name} = ${name};`;
    }
  );

  // export default value -> module.exports = value
  transformed = transformed.replace(
    /export\s+default\s+([^;\n]+)/g,
    (match: string, value: string) => {
      return `module.exports = ${value}`;
    }
  );

  // export { name1, name2 as alias } -> module.exports.name1 = name1; module.exports.alias = name2
  transformed = transformed.replace(
    /export\s*\{([^}]+)\}/g,
    (match: string, exportsList: string) => {
      const exports = exportsList.split(",").map((s: string) => s.trim());
      let result = "";
      for (const exp of exports) {
        if (exp.includes(" as ")) {
          const [original, alias] = exp
            .split(" as ")
            .map((s: string) => s.trim());
          result += `module.exports.${alias} = ${original};`;
        } else {
          result += `module.exports.${exp} = ${exp};`;
        }
      }
      return result;
    }
  );

  return transformed;
}

function bundleModules(
  modules: Map<string, Module>,
  imports: Array<{
    path: string;
    type: string;
    name?: string;
    aliases?: string[];
  }>
): { bundledCode: string; transformedScript: string } {
  const bundledCode: string[] = [];

  // Create a namespace for all modules
  bundledCode.push("window.__BundledModules = {};");

  // Add each module as an IIFE with transformed exports
  for (const [importPath, module] of modules) {
    const transformedContent = transformExports(module.content);
    const wrappedModule = `
(function() {
    const module = { exports: {} };
    const exports = module.exports;
    
    ${transformedContent}
    
    window.__BundledModules['${module.name}'] = module.exports;
})();`;
    bundledCode.push(wrappedModule);
  }

  // Generate module replacement code for the main script
  let moduleReplacements = "";
  for (const importObj of imports) {
    const moduleName = path.basename(
      importObj.path,
      path.extname(importObj.path)
    );

    if (importObj.type === "default") {
      moduleReplacements += `const ${importObj.name} = window.__BundledModules['${moduleName}'];\n`;
    } else if (importObj.type === "namespace") {
      moduleReplacements += `const ${importObj.name} = window.__BundledModules['${moduleName}'];\n`;
    } else if (importObj.type === "mixed") {
      // Handle mixed default + named imports
      if (importObj.name) {
        moduleReplacements += `const ${importObj.name} = window.__BundledModules['${moduleName}'];\n`;
      }
      if (importObj.aliases && importObj.aliases.length > 0) {
        const moduleVar = `__module_${moduleName}`;
        moduleReplacements += `const ${moduleVar} = window.__BundledModules['${moduleName}'];\n`;
        for (const alias of importObj.aliases) {
          moduleReplacements += `const ${alias} = ${moduleVar}.${alias};\n`;
        }
      }
    } else if (importObj.type === "named" && importObj.aliases) {
      const moduleVar = `__module_${moduleName}`;
      moduleReplacements += `const ${moduleVar} = window.__BundledModules['${moduleName}'];\n`;
      for (const alias of importObj.aliases) {
        moduleReplacements += `const ${alias} = ${moduleVar}.${alias};\n`;
      }
    }
  }

  return {
    bundledCode: bundledCode.join("\n"),
    transformedScript: moduleReplacements,
  };
}

/**
 * 4. Game CEF API mocking (FiveM, RAGE:MP, alt:V, RedM)
 */
function getCEFAPIMocks(): string {
  return `
// ============================================
// SPreview - CEF API Mocks for Game Mod Development
// ============================================

// RAGE:MP API Mock
window.mp = {
    trigger: function(event, ...args) {
        console.log('%c[RAGE:MP]%c mp.trigger:', 'color: #ff6b6b; font-weight: bold', 'color: inherit', event, args);
    },
    invoke: function(func, ...args) {
        console.log('%c[RAGE:MP]%c mp.invoke:', 'color: #ff6b6b; font-weight: bold', 'color: inherit', func, args);
        return Promise.resolve(null);
    },
    events: {
        add: function(event, callback) {
            console.log('%c[RAGE:MP]%c mp.events.add:', 'color: #ff6b6b; font-weight: bold', 'color: inherit', event);
            window.__rageEvents = window.__rageEvents || {};
            window.__rageEvents[event] = callback;
        },
        call: function(event, ...args) {
            console.log('%c[RAGE:MP]%c mp.events.call:', 'color: #ff6b6b; font-weight: bold', 'color: inherit', event, args);
        }
    }
};

// alt:V API Mock
window.alt = {
    emit: function(event, ...args) {
        console.log('%c[alt:V]%c alt.emit:', 'color: #4ecdc4; font-weight: bold', 'color: inherit', event, args);
    },
    on: function(event, callback) {
        console.log('%c[alt:V]%c alt.on:', 'color: #4ecdc4; font-weight: bold', 'color: inherit', event);
        window.__altEvents = window.__altEvents || {};
        window.__altEvents[event] = callback;
    },
    off: function(event) {
        console.log('%c[alt:V]%c alt.off:', 'color: #4ecdc4; font-weight: bold', 'color: inherit', event);
    }
};

// FiveM/RedM (CitizenFX) API Mock
window.GetParentResourceName = function() {
    return 'spreview-mock-resource';
};

window.SendNUIMessage = function(data) {
    console.log('%c[FiveM/RedM]%c SendNUIMessage:', 'color: #f39c12; font-weight: bold', 'color: inherit', data);
};

// Simulated fetch override for FiveM NUI callbacks
const originalFetch = window.fetch;
window.fetch = function(url, options) {
    if (typeof url === 'string' && url.startsWith('https://')) {
        // Let real HTTPS requests through
        return originalFetch.apply(this, arguments);
    }
    
    // Mock NUI callback responses
    const resourceName = window.GetParentResourceName();
    if (typeof url === 'string' && url.includes(resourceName)) {
        const endpoint = url.split('/').pop();
        console.log('%c[FiveM/RedM]%c NUI Callback:', 'color: #f39c12; font-weight: bold', 'color: inherit', endpoint, options?.body ? JSON.parse(options.body) : {});
        return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ success: true, mock: true })
        });
    }
    
    return originalFetch.apply(this, arguments);
};

// NUI Message listener helper
window.RegisterNUICallback = function(name, callback) {
    console.log('%c[FiveM/RedM]%c RegisterNUICallback:', 'color: #f39c12; font-weight: bold', 'color: inherit', name);
    window.__nuiCallbacks = window.__nuiCallbacks || {};
    window.__nuiCallbacks[name] = callback;
};

// Helper to simulate receiving NUI messages (for testing)
window.__simulateNUIMessage = function(action, data) {
    window.postMessage({ action, ...data }, '*');
};

// Console ready message
window.addEventListener('load', function() {
    console.log('%c[SPreview]%c CEF UI Preview Ready', 'color: #9b59b6; font-weight: bold; font-size: 14px', 'color: inherit; font-size: 14px');
    console.log('%c  Mocked APIs: RAGE:MP (mp.*), alt:V (alt.*), FiveM/RedM (fetch, NUI)', 'color: #888');
});`;
}

/**
 * 5. Parses the Svelte content into Script, Style, and Template blocks.
 */
function parseSvelteSimple(content: string): {
  scriptContent: string;
  styleContent: string;
  htmlContent: string;
} {
  // Regex to capture content inside <script>...</script>
  const scriptMatch = content.match(/<script[^>]*>([\s\S]*?)<\/script>/);
  const scriptContent = scriptMatch ? scriptMatch[1] : "";

  // Regex to capture content inside <style>...</style>
  const styleMatch = content.match(/<style[^>]*>([\s\S]*?)<\/style>/);
  const styleContent = styleMatch ? styleMatch[1] : "";

  // Remove the script and style tags to isolate the template/HTML
  let htmlContent = content
    .replace(/<script[^>]*>[\s\S]*?<\/script>/g, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/g, "")
    .trim();

  return { scriptContent, styleContent, htmlContent };
}

/**
 * 6. Generates the final HTML string for the Webview.
 */
function getWebviewContent(
  parts: { scriptContent: string; styleContent: string; htmlContent: string },
  bundledModules: string = "",
  moduleReplacements: string = "",
  fileName: string = "Preview",
  nonce: string = ""
) {
  return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data: https:;">
    <title>SPreview: ${fileName}</title>
    <style>
        /* SPreview base styles */
        body { padding: 10px; margin: 0; background-color: var(--vscode-editor-background); color: var(--vscode-editor-foreground); }
        
        /* Hot reload indicator */
        #spreview-reload-indicator {
            position: fixed;
            top: 8px;
            right: 8px;
            background: rgba(155, 89, 182, 0.9);
            color: white;
            padding: 4px 10px;
            border-radius: 4px;
            font-size: 11px;
            font-family: system-ui, -apple-system, sans-serif;
            z-index: 99999;
            opacity: 0;
            transition: opacity 0.3s ease;
            pointer-events: none;
        }
        #spreview-reload-indicator.visible { opacity: 1; }
        
        /* Error overlay */
        #spreview-error-overlay {
            position: fixed;
            bottom: 0;
            left: 0;
            right: 0;
            background: rgba(231, 76, 60, 0.95);
            color: white;
            padding: 12px 16px;
            font-family: 'Consolas', 'Monaco', monospace;
            font-size: 12px;
            z-index: 99998;
            max-height: 150px;
            overflow-y: auto;
            display: none;
        }
        #spreview-error-overlay.visible { display: block; }
        #spreview-error-overlay .error-title { font-weight: bold; margin-bottom: 6px; }
        #spreview-error-overlay .error-stack { opacity: 0.85; white-space: pre-wrap; }
        #spreview-error-overlay .close-btn {
            position: absolute;
            top: 8px;
            right: 12px;
            cursor: pointer;
            opacity: 0.7;
        }
        #spreview-error-overlay .close-btn:hover { opacity: 1; }
        
        /* User styles */
        ${parts.styleContent}
    </style>
</head>
<body>
    <!-- SPreview UI elements -->
    <div id="spreview-reload-indicator">Reloaded</div>
    <div id="spreview-error-overlay">
        <span class="close-btn" onclick="this.parentElement.classList.remove('visible')">✕</span>
        <div class="error-title"></div>
        <div class="error-stack"></div>
    </div>
    
    <!-- User content -->
    ${parts.htmlContent}

    <script nonce="${nonce}">
        // SPreview error handling
        (function() {
            const errorOverlay = document.getElementById('spreview-error-overlay');
            const reloadIndicator = document.getElementById('spreview-reload-indicator');
            
            // Show reload indicator briefly
            reloadIndicator.classList.add('visible');
            setTimeout(() => reloadIndicator.classList.remove('visible'), 800);
            
            // Global error handler
            window.onerror = function(msg, url, line, col, error) {
                errorOverlay.querySelector('.error-title').textContent = msg;
                errorOverlay.querySelector('.error-stack').textContent = 
                    (error && error.stack) ? error.stack : 'Line ' + line + ', Col ' + col;
                errorOverlay.classList.add('visible');
                return false;
            };
            
            // Promise rejection handler
            window.onunhandledrejection = function(event) {
                errorOverlay.querySelector('.error-title').textContent = 'Unhandled Promise Rejection';
                errorOverlay.querySelector('.error-stack').textContent = 
                    event.reason ? (event.reason.stack || event.reason.message || String(event.reason)) : 'Unknown error';
                errorOverlay.classList.add('visible');
            };
        })();
        
        // Game CEF API Mocks
        ${getCEFAPIMocks()}
        
        // Bundled Modules
        ${bundledModules}
        
        // Main Component Script
        (function() {
            console.log('%c[SPreview]%c Script loaded: ${fileName}', 'color: #9b59b6; font-weight: bold', 'color: inherit');
            try {
                // Module replacements
                ${moduleReplacements}
                
                // User script
                ${parts.scriptContent}
            } catch (e) {
                console.error('[SPreview Script Error]', e);
                const errorOverlay = document.getElementById('spreview-error-overlay');
                errorOverlay.querySelector('.error-title').textContent = e.message || 'Script Error';
                errorOverlay.querySelector('.error-stack').textContent = e.stack || '';
                errorOverlay.classList.add('visible');
            }
        })();
    </script>
</body>
</html>`;
}

/**
 * 7. The main activation function for the extension.
 */
export function activate(context: vscode.ExtensionContext) {
  let disposable = vscode.commands.registerCommand(
    "spreview.showPreview",
    () => {
      const editor = vscode.window.activeTextEditor;

      if (!editor || editor.document.languageId !== "svelte") {
        vscode.window.showInformationMessage(
          "SPreview: Open a Svelte file (.svelte) to see the preview."
        );
        return;
      }

      // Create and show a new webview panel
      const panel = vscode.window.createWebviewPanel(
        "spreview", // Identifies the type of the webview
        "SPreview: " + path.basename(editor.document.fileName), // Title of the panel displayed to the user
        vscode.ViewColumn.Beside, // Show in the column next to the active editor
        {
          enableScripts: true, // Allow scripts to run in the webview
        }
      );

      // Initial load of content
      updateWebview(panel, editor.document);

      // Debounced update for better performance
      let updateTimeout: NodeJS.Timeout | undefined;
      const debouncedUpdate = (doc: vscode.TextDocument) => {
        if (updateTimeout) {
          clearTimeout(updateTimeout);
        }
        updateTimeout = setTimeout(() => {
          updateWebview(panel, doc);
        }, 150);
      };

      // Listen for changes in the active document and update the preview automatically
      const changeListener = vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document === editor.document) {
          debouncedUpdate(e.document);
        }
      });

      // Clean up resources when the panel is disposed
      panel.onDidDispose(
        () => {
          if (updateTimeout) {
            clearTimeout(updateTimeout);
          }
          changeListener.dispose();
        },
        null,
        context.subscriptions
      );
    }
  );

  context.subscriptions.push(disposable);
}

// Generate a nonce for CSP
function getNonce(): string {
  let text = "";
  const possible =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}

// Helper function to handle updating the content with import bundling
async function updateWebview(
  panel: vscode.WebviewPanel,
  document: vscode.TextDocument
) {
  try {
    const svelteCode = document.getText();
    const parts = parseSvelteSimple(svelteCode);

    // Parse and bundle imports
    const parsedImports = parseImports(parts.scriptContent);
    const modules = await resolveImports(
      path.dirname(document.uri.fsPath),
      parsedImports.imports
    );
    const { bundledCode, transformedScript } = bundleModules(
      modules,
      parsedImports.imports
    );

    // Update script content to use bundled modules
    const enhancedScript =
      transformedScript + "\n" + parsedImports.cleanedContent;

    // Set the HTML content with bundled modules
    const fileName = path.basename(document.uri.fsPath);
    const nonce = getNonce();
    panel.webview.html = getWebviewContent(
      { ...parts, scriptContent: enhancedScript },
      bundledCode,
      transformedScript,
      fileName,
      nonce
    );
  } catch (error) {
    vscode.window.showErrorMessage(
      `SPreview: Failed to update preview - ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

// This method is called when your extension is deactivated
export function deactivate() {}
