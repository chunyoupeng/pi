# RPC Extension UI

Extensions can request user interaction through `ctx.ui`. In RPC mode, supported calls become a request/response subprotocol alongside normal [RPC commands](rpc-commands.md) and [session events](json.md).

There are two categories of extension UI methods:

- **Dialog methods** (`select`, `confirm`, `input`, `editor`): emit an `extension_ui_request` on stdout and block until the client sends back an `extension_ui_response` on stdin with the matching `id`.
- **Fire-and-forget methods** (`notify`, `setStatus`, `setWidget`, `setTitle`, `set_editor_text`, `setWorkingMessage`, `setWorkingVisible`, `setHiddenThinkingLabel`, `setToolsExpanded`, `setWorkingIndicator`): emit an `extension_ui_request` on stdout but do not expect a response. The client can display the information or ignore it.
- **Surfaces** (`custom()`, component widgets, `setFooter()`, `setHeader()`, `setEditorComponent()`): off until the client opts in; see [Surfaces](#surfaces).

If a dialog method includes a `timeout` field, the agent-side will auto-resolve with a default value when the timeout expires. The client does not need to track timeouts.

## Limitations

Some `ExtensionUIContext` methods are not supported or degraded in RPC mode because they require direct terminal UI access:

- Without surfaces enabled, `custom()` returns `undefined`, and component widgets, `setFooter()`, `setHeader()` and `setEditorComponent()` show nothing. `ctx.ui.supportsComponents()` tells an extension which case applies.
- `onTerminalInput()` returns a no-op unsubscribe function: the client sends no raw terminal input outside surfaces.
- `addAutocompleteProvider()` is a no-op: the client completes its own editor.
- `getEditorText()` returns the custom editor's text, or `""` for the client's own editor, which cannot be read synchronously.
- `pasteToEditor()` delegates to `setEditorText()` without terminal paste handling.

`setTheme()` switches and saves the theme as interactive mode does and emits a `theme_changed` record; clients read the colors with [`get_theme`](rpc-commands.md#get_theme).

Note: `ctx.mode` is `"rpc"` and `ctx.hasUI` is `true` in RPC mode because the dialog and fire-and-forget methods are functional via the extension UI sub-protocol. Use `ctx.ui.supportsComponents()` before showing components.

## Surfaces

A client that renders extension components opts in by sending its size in character cells:

```json
{"type": "extension_ui_surface_size", "columns": 100, "rows": 40}
```

From then on, each component an extension shows runs in a headless TUI in the Pi process, and every frame it renders arrives as a `surface` request. One surface keeps its `id` across frames; `lines` holds the rendered lines with ANSI styling, and `lines` is absent once the surface closed. `kind` is `custom` (a `custom()` call, which waits for its component to finish), `footer`, `header`, `widget` (with `key` and `placement`) or `editor` (a custom editor from `setEditorComponent()`, shown in place of the client's editor). When a custom editor submits, Pi emits `{"method": "editorSubmit", "text": "..."}`; the client submits the text as it submits its own editor's (a prompt, a steer while running, a command). Footers, headers and widgets set before the opt-in are shown then. Send the size again when it changes.

```json
{"type": "extension_ui_request", "id": "surface-1", "method": "surface", "kind": "custom", "lines": ["Pick a model", "> gpt-6", "  claude"]}
```

Key input goes to a surface as the bytes a terminal would send (`\r` for Enter, `\x1b` for Escape, `\x1b[A` for Up, `\x7f` for Backspace):

```json
{"type": "extension_ui_surface_input", "id": "surface-1", "data": "\u001b[B"}
```

## Requests from Pi

All requests have `type: "extension_ui_request"`, a unique `id`, and a `method` field.

### select

Prompt the user to choose from a list. Dialog methods with a `timeout` field include the timeout in milliseconds; the agent auto-resolves with `undefined` if the client doesn't respond in time.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-1",
  "method": "select",
  "title": "Allow dangerous command?",
  "options": ["Allow", "Block"],
  "timeout": 10000
}
```

Expected response: `extension_ui_response` with `value` (the selected option string) or `cancelled: true`.

### confirm

Prompt the user for yes/no confirmation.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-2",
  "method": "confirm",
  "title": "Clear session?",
  "message": "All messages will be lost.",
  "timeout": 5000
}
```

Expected response: `extension_ui_response` with `confirmed: true/false` or `cancelled: true`.

### input

Prompt the user for free-form text.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-3",
  "method": "input",
  "title": "Enter a value",
  "placeholder": "type something..."
}
```

Expected response: `extension_ui_response` with `value` (the entered text) or `cancelled: true`.

### editor

Open a multi-line text editor with optional prefilled content.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-4",
  "method": "editor",
  "title": "Edit some text",
  "prefill": "Line 1\nLine 2\nLine 3"
}
```

Expected response: `extension_ui_response` with `value` (the edited text) or `cancelled: true`.

### notify

Display a notification. Fire-and-forget, no response expected.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-5",
  "method": "notify",
  "message": "Command blocked by user",
  "notifyType": "warning"
}
```

The `notifyType` field is `"info"`, `"warning"`, or `"error"`. Defaults to `"info"` if omitted.

### setStatus

Set or clear a status entry in the footer/status bar. Fire-and-forget.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-6",
  "method": "setStatus",
  "statusKey": "my-ext",
  "statusText": "Turn 3 running..."
}
```

Send `statusText: undefined` (or omit it) to clear the status entry for that key.

### setWidget

Set or clear a widget (block of text lines) displayed above or below the editor. Fire-and-forget.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-7",
  "method": "setWidget",
  "widgetKey": "my-ext",
  "widgetLines": ["--- My Widget ---", "Line 1", "Line 2"],
  "widgetPlacement": "aboveEditor"
}
```

Send `widgetLines: undefined` (or omit it) to clear the widget. The `widgetPlacement` field is `"aboveEditor"` (default) or `"belowEditor"`. Only string arrays are supported in RPC mode; component factories are ignored.

### setTitle

Set the terminal window/tab title. Fire-and-forget.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-8",
  "method": "setTitle",
  "title": "pi - my project"
}
```

### set_editor_text

Set the text in the input editor. Fire-and-forget.

```json
{
  "type": "extension_ui_request",
  "id": "uuid-9",
  "method": "set_editor_text",
  "text": "prefilled text for the user"
}
```

### setWorkingMessage, setWorkingVisible, setHiddenThinkingLabel, setToolsExpanded

Interactive mode's working line text and visibility, the label shown for hidden thinking, and the tool output expansion state:

```json
{"type": "extension_ui_request", "id": "uuid-9", "method": "setWorkingMessage", "message": "Indexing files…"}
{"type": "extension_ui_request", "id": "uuid-10", "method": "setWorkingVisible", "visible": false}
{"type": "extension_ui_request", "id": "uuid-11", "method": "setHiddenThinkingLabel", "label": "Reasoning…"}
{"type": "extension_ui_request", "id": "uuid-12", "method": "setToolsExpanded", "expanded": true}
```

An absent `message` or `label` restores the default.

`setWorkingIndicator` carries the spinner's animation `frames` (an empty array hides it) and `intervalMs`; both are absent to restore the default.

## Responses to Pi

Responses are sent for dialog methods only (`select`, `confirm`, `input`, `editor`). The `id` must match the request.

### Value response (select, input, editor)

```json
{"type": "extension_ui_response", "id": "uuid-1", "value": "Allow"}
```

### Confirmation response (confirm)

```json
{"type": "extension_ui_response", "id": "uuid-2", "confirmed": true}
```

### Cancellation response (any dialog)

Dismiss any dialog method. The extension receives `undefined` (for select/input/editor) or `false` (for confirm).

```json
{"type": "extension_ui_response", "id": "uuid-3", "cancelled": true}
```

## Example

See the checked [RPC extension UI client](../examples/rpc-extension-ui.ts) and its [demo extension](../examples/extensions/rpc-demo.ts).

The exported request and response unions are defined in [`rpc-types.ts`](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/modes/rpc/rpc-types.ts). See [Extensions](extensions.md#ui-and-modes) for mode-independent extension guidance.
