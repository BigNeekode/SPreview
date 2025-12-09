# Changelog

All notable changes to the SPreview extension will be documented in this file.

## [1.0.0] - 2024-12-09

### Added

- Initial release
- Live preview of Svelte components for CEF UI development
- CEF API mocks for game mod frameworks:
  - **RAGE:MP**: `mp.trigger()`, `mp.invoke()`, `mp.events.*`
  - **alt:V**: `alt.emit()`, `alt.on()`, `alt.off()`
  - **FiveM/RedM**: NUI fetch callbacks, `GetParentResourceName()`, `SendNUIMessage()`
- Automatic ES6 module bundling for local imports
- Error overlay with stack traces
- Hot reload indicator
- Keyboard shortcut: `Ctrl+Alt+V` (Windows/Linux) / `Cmd+Alt+V` (Mac)
- Editor title bar preview button
- Context menu integration
- Debounced updates for better performance
