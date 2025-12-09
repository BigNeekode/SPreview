# SPreview

**Svelte CEF UI Previewer for Game Mod Development**

A VS Code extension for previewing Svelte components designed for CEF (Chromium Embedded Framework) UIs in game mods like FiveM, RAGE:MP, alt:V, and RedM.

## Features

- **Live Preview** - Real-time preview of Svelte components as you type
- **CEF API Mocks** - Built-in mocks for common game mod frameworks:
  - **RAGE:MP** - `mp.trigger()`, `mp.invoke()`, `mp.events.*`
  - **alt:V** - `alt.emit()`, `alt.on()`, `alt.off()`
  - **FiveM/RedM** - `fetch()` NUI callbacks, `GetParentResourceName()`, `SendNUIMessage()`
- **Module Bundling** - Automatic resolution and bundling of local ES6 imports
- **Error Overlay** - Visual error display for quick debugging
- **Hot Reload Indicator** - Visual feedback when preview updates

## Usage

1. Open a `.svelte` file
2. Use one of these methods to open the preview:
   - **Keyboard**: `Ctrl+Alt+V` (Windows/Linux) or `Cmd+Alt+V` (Mac)
   - **Command Palette**: Run `SPreview: Open CEF Preview`
   - **Editor Title**: Click the preview icon in the editor title bar
   - **Context Menu**: Right-click in the editor and select `SPreview: Open CEF Preview`

## CEF API Mocking

The preview automatically mocks common game mod CEF APIs. All API calls are logged to the browser console with color-coded prefixes:

```javascript
// RAGE:MP
mp.trigger("eventName", data); // Logged as [RAGE:MP]

// alt:V
alt.emit("eventName", data); // Logged as [alt:V]

// FiveM/RedM
fetch(`https://${GetParentResourceName()}/callback`, {
  method: "POST",
  body: JSON.stringify({ action: "test" }),
}); // Logged as [FiveM/RedM]
```

### Testing NUI Messages (FiveM/RedM)

Use the helper function to simulate incoming NUI messages:

```javascript
// In browser console
window.__simulateNUIMessage("showUI", { visible: true });
```

## Limitations

- **No Svelte Reactivity** - This is a static preview; Svelte's reactive features (`$:`, stores, bindings) won't work
- **Local Imports Only** - Only relative imports (starting with `./` or `../`) are bundled
- **No TypeScript** - TypeScript in `<script lang="ts">` is not transpiled

## Development

```bash
# Install dependencies
npm install

# Compile
npm run compile

# Watch mode
npm run watch
```

## Support

If you find this extension helpful, consider supporting the development:

[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20Me-ff5e5b?logo=ko-fi&logoColor=white)](https://ko-fi.com/niky_01)

## License

MIT
