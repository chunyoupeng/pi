/**
 * RPC mode: Headless operation with JSON stdin/stdout protocol.
 *
 * Used for embedding the agent in other applications.
 * Receives commands as JSON on stdin, outputs events and responses as JSON on stdout.
 *
 * Protocol:
 * - Commands: JSON objects with `type` field, optional `id` for correlation
 * - Responses: JSON objects with `type: "response"`, `command`, `success`, and optional `data`/`error`
 * - Events: AgentSessionEvent objects streamed as they occur
 * - Extension UI: Extension UI requests are emitted, client responds with extension_ui_response
 */

import * as crypto from "node:crypto";
import type { Component, EditorComponent, TUI } from "@earendil-works/pi-tui";
import type { AgentSessionRuntime } from "../../core/agent-session-runtime.ts";
import type {
	EditorFactory,
	ExtensionUIContext,
	ExtensionUIDialogOptions,
	ExtensionWidgetOptions,
	WorkingIndicatorOptions,
} from "../../core/extensions/index.ts";
import { FooterDataProvider } from "../../core/footer-data-provider.ts";
import { KeybindingsManager } from "../../core/keybindings.ts";
import {
	flushRawStdout,
	takeOverStdout,
	waitForRawStdoutBackpressure,
	writeRawStdout,
} from "../../core/output-guard.ts";
import { SessionManager } from "../../core/session-manager.ts";
import { killTrackedDetachedChildren } from "../../utils/shell.ts";
import { writeDiagnosticsToStderr } from "../diagnostics-stderr.ts";
import {
	getAvailableThemesWithPaths,
	getEditorTheme,
	getResolvedThemeColors,
	getThemeByName,
	getThemeExportColors,
	isLightTheme,
	resolveThemeSetting,
	SYSTEM_THEME_NAME,
	setTheme,
	setThemeInstance,
	Theme,
	theme,
} from "../interactive/theme/theme.ts";
import { toJsonEvent } from "../json-event.ts";
import { attachJsonlLineReader, serializeJsonLine } from "./jsonl.ts";
import { RpcSurfaces } from "./rpc-surfaces.ts";
import type {
	RpcCommand,
	RpcExtensionUIRequest,
	RpcExtensionUIResponse,
	RpcResponse,
	RpcSessionState,
	RpcSessionSummary,
	RpcSlashCommand,
	RpcSurfaceInput,
} from "./rpc-types.ts";

// Re-export types for consumers
export type {
	RpcCommand,
	RpcExtensionUIRequest,
	RpcExtensionUIResponse,
	RpcResponse,
	RpcSessionState,
	RpcSessionSummary,
} from "./rpc-types.ts";

/**
 * Run in RPC mode.
 * Listens for JSON commands on stdin, outputs events and responses on stdout.
 */
export async function runRpcMode(runtimeHost: AgentSessionRuntime): Promise<never> {
	takeOverStdout();
	let session = runtimeHost.session;
	let unsubscribe: (() => void) | undefined;
	let unsubscribeBackpressure: (() => void) | undefined;

	const output = (obj: RpcResponse | RpcExtensionUIRequest | object) => {
		writeRawStdout(serializeJsonLine(obj));
	};

	const success = <T extends RpcCommand["type"]>(
		id: string | undefined,
		command: T,
		data?: object | null,
	): RpcResponse => {
		if (data === undefined) {
			return { id, type: "response", command, success: true } as RpcResponse;
		}
		return { id, type: "response", command, success: true, data } as RpcResponse;
	};

	const error = (id: string | undefined, command: string, message: string): RpcResponse => {
		return { id, type: "response", command, success: false, error: message };
	};

	// Extension components (custom(), footer, header, component widgets), rendered to lines for the client.
	const surfaces = new RpcSurfaces(output);
	let keybindings: KeybindingsManager | undefined;
	let footerData: FooterDataProvider | undefined;
	// A custom editor from setEditorComponent(), shown to the client as an `editor` surface.
	let editorFactory: EditorFactory | undefined;
	let customEditor: EditorComponent | undefined;
	// The client's tool output expansion, as extensions last set it.
	let toolsExpanded = false;

	// Pending extension UI requests waiting for response
	const pendingExtensionRequests = new Map<
		string,
		{ resolve: (value: any) => void; reject: (error: Error) => void }
	>();

	// Extension shutdown requests (ctx.shutdown()) wait until input is attached, no command is
	// being handled, and the session is idle. See checkShutdownRequested().
	let shutdownRequested = false;
	let shuttingDown = false;
	let inputReady = false;
	let activeCommands = 0;
	// SIGTERM/SIGHUP received so far. Only a repeated signal forces exit during shutdown.
	let signalCount = 0;

	/** Helper for dialog methods with signal/timeout support */
	function createDialogPromise<T>(
		opts: ExtensionUIDialogOptions | undefined,
		defaultValue: T,
		request: Record<string, unknown>,
		parseResponse: (response: RpcExtensionUIResponse) => T,
	): Promise<T> {
		if (opts?.signal?.aborted) return Promise.resolve(defaultValue);

		const id = crypto.randomUUID();
		return new Promise((resolve, reject) => {
			let timeoutId: ReturnType<typeof setTimeout> | undefined;

			const cleanup = () => {
				if (timeoutId) clearTimeout(timeoutId);
				opts?.signal?.removeEventListener("abort", onAbort);
				pendingExtensionRequests.delete(id);
			};

			const onAbort = () => {
				cleanup();
				resolve(defaultValue);
			};
			opts?.signal?.addEventListener("abort", onAbort, { once: true });

			if (opts?.timeout) {
				timeoutId = setTimeout(() => {
					cleanup();
					resolve(defaultValue);
				}, opts.timeout);
			}

			pendingExtensionRequests.set(id, {
				resolve: (response: RpcExtensionUIResponse) => {
					cleanup();
					resolve(parseResponse(response));
				},
				reject,
			});
			output({ type: "extension_ui_request", id, ...request } as RpcExtensionUIRequest);
		});
	}

	// The appearance the client last asked a theme for; it picks between `light/dark` theme settings.
	let clientAppearance: "light" | "dark" = "dark";

	/** Applies and saves a theme setting (a name, or `light/dark` names), as the interactive theme selector does. */
	const applyThemeSetting = (setting: string): { success: boolean; error?: string } => {
		const name = resolveThemeSetting(setting, clientAppearance) ?? setting;
		const result = setTheme(name);
		if (result.success && session.settingsManager.getTheme() !== setting) session.settingsManager.setTheme(setting);
		return result;
	};

	/**
	 * Create an extension UI context that uses the RPC protocol.
	 */
	const createExtensionUIContext = (): ExtensionUIContext => ({
		select: (title, options, opts) =>
			createDialogPromise(opts, undefined, { method: "select", title, options, timeout: opts?.timeout }, (r) =>
				"cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined,
			),

		confirm: (title, message, opts) =>
			createDialogPromise(opts, false, { method: "confirm", title, message, timeout: opts?.timeout }, (r) =>
				"cancelled" in r && r.cancelled ? false : "confirmed" in r ? r.confirmed : false,
			),

		input: (title, placeholder, opts) =>
			createDialogPromise(opts, undefined, { method: "input", title, placeholder, timeout: opts?.timeout }, (r) =>
				"cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined,
			),

		notify(message: string, type?: "info" | "warning" | "error"): void {
			// Fire and forget - no response needed
			output({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "notify",
				message,
				notifyType: type,
			} as RpcExtensionUIRequest);
		},

		onTerminalInput(): () => void {
			// Raw terminal input not supported in RPC mode
			return () => {};
		},

		setStatus(key: string, text: string | undefined): void {
			footerData?.setExtensionStatus(key, text);
			// Fire and forget - no response needed
			output({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "setStatus",
				statusKey: key,
				statusText: text,
			} as RpcExtensionUIRequest);
		},

		setWorkingMessage(message?: string): void {
			output({ type: "extension_ui_request", id: crypto.randomUUID(), method: "setWorkingMessage", message });
		},

		setWorkingVisible(visible: boolean): void {
			output({ type: "extension_ui_request", id: crypto.randomUUID(), method: "setWorkingVisible", visible });
		},

		setWorkingIndicator(options?: WorkingIndicatorOptions): void {
			output({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "setWorkingIndicator",
				frames: options?.frames,
				intervalMs: options?.intervalMs,
			});
		},

		setHiddenThinkingLabel(label?: string): void {
			output({ type: "extension_ui_request", id: crypto.randomUUID(), method: "setHiddenThinkingLabel", label });
		},

		setWidget(
			key: string,
			content: string[] | ((tui: TUI, theme: Theme) => Component & { dispose?(): void }) | undefined,
			options?: ExtensionWidgetOptions,
		): void {
			if (content === undefined || Array.isArray(content)) {
				surfaces.closeKeyed("widget", key);
				output({
					type: "extension_ui_request",
					id: crypto.randomUUID(),
					method: "setWidget",
					widgetKey: key,
					widgetLines: content,
					widgetPlacement: options?.placement,
				} as RpcExtensionUIRequest);
				return;
			}
			surfaces.show("widget", key, options?.placement, (tui) => content(tui, theme));
		},

		setFooter(factory) {
			footerData?.dispose();
			footerData = undefined;
			if (!factory) {
				surfaces.closeKeyed("footer");
				return;
			}
			const data = new FooterDataProvider(session.sessionManager.getCwd());
			footerData = data;
			surfaces.show("footer", undefined, undefined, (tui) => factory(tui, theme, data));
		},

		setHeader(factory) {
			if (!factory) {
				surfaces.closeKeyed("header");
				return;
			}
			surfaces.show("header", undefined, undefined, (tui) => factory(tui, theme));
		},

		setTitle(title: string): void {
			// Fire and forget - host can implement terminal title control
			output({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "setTitle",
				title,
			} as RpcExtensionUIRequest);
		},

		custom(factory) {
			// A client that does not render surfaces gets the old behavior: nothing shows and the result is undefined.
			if (!surfaces.enabled) return Promise.resolve(undefined as never);
			const surface = surfaces.openCustom();
			return new Promise((resolve, reject) => {
				const done = (result: Parameters<typeof resolve>[0]) => {
					surface.close();
					resolve(result);
				};
				keybindings ??= KeybindingsManager.create();
				Promise.resolve(factory(surface.tui, theme, keybindings, done)).then(
					(component) => surface.mount(component),
					(factoryError: unknown) => {
						surface.close();
						reject(factoryError);
					},
				);
			});
		},

		pasteToEditor(text: string): void {
			// Paste handling not supported in RPC mode - falls back to setEditorText
			this.setEditorText(text);
		},

		setEditorText(text: string): void {
			customEditor?.setText(text);
			// Fire and forget - host can implement editor control
			output({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "set_editor_text",
				text,
			} as RpcExtensionUIRequest);
		},

		getEditorText(): string {
			// The client's own editor cannot be read synchronously; a custom editor runs here.
			return customEditor?.getText() ?? "";
		},

		async editor(title: string, prefill?: string): Promise<string | undefined> {
			const id = crypto.randomUUID();
			return new Promise((resolve, reject) => {
				pendingExtensionRequests.set(id, {
					resolve: (response: RpcExtensionUIResponse) => {
						if ("cancelled" in response && response.cancelled) {
							resolve(undefined);
						} else if ("value" in response) {
							resolve(response.value);
						} else {
							resolve(undefined);
						}
					},
					reject,
				});
				output({ type: "extension_ui_request", id, method: "editor", title, prefill } as RpcExtensionUIRequest);
			});
		},

		addAutocompleteProvider(): void {
			// Autocomplete provider composition is not supported in RPC mode
		},

		setEditorComponent(factory) {
			editorFactory = factory;
			customEditor = undefined;
			if (!factory) {
				surfaces.closeKeyed("editor");
				return;
			}
			surfaces.show("editor", undefined, undefined, (tui) => {
				keybindings ??= KeybindingsManager.create();
				const editor = factory(tui, getEditorTheme(), keybindings);
				// The client submits the text the way it submits its own editor's text.
				editor.onSubmit = (text) => {
					editor.setText("");
					output({ type: "extension_ui_request", id: crypto.randomUUID(), method: "editorSubmit", text });
				};
				customEditor = editor;
				return editor;
			});
		},

		getEditorComponent() {
			return editorFactory;
		},

		supportsComponents() {
			return surfaces.enabled;
		},

		get theme() {
			return theme;
		},

		getAllThemes() {
			return getAvailableThemesWithPaths();
		},

		getTheme(name: string) {
			return getThemeByName(name);
		},

		setTheme(themeOrName: string | Theme) {
			if (themeOrName instanceof Theme) {
				setThemeInstance(themeOrName);
				output({ type: "theme_changed" });
				return { success: true };
			}
			const result = applyThemeSetting(themeOrName);
			if (result.success) output({ type: "theme_changed" });
			return result;
		},

		getToolsExpanded() {
			return toolsExpanded;
		},

		setToolsExpanded(expanded: boolean) {
			toolsExpanded = expanded;
			output({ type: "extension_ui_request", id: crypto.randomUUID(), method: "setToolsExpanded", expanded });
		},
	});

	runtimeHost.setRebindSession(async () => {
		await rebindSession();
		// stderr, never stdout: stdout carries the RPC protocol.
		writeDiagnosticsToStderr(runtimeHost.takeUnreportedDiagnostics());
	});

	const rebindSession = async (): Promise<void> => {
		session = runtimeHost.session;
		// Subscribe before binding so events emitted by session_start handlers (e.g. appended entries) reach the client.
		unsubscribe?.();
		unsubscribeBackpressure?.();
		unsubscribe = session.subscribe((event) => {
			output(toJsonEvent(event));
			if (event.type === "agent_settled") {
				checkShutdownRequested();
			}
		});
		unsubscribeBackpressure = session.agent.subscribe(async () => {
			await waitForRawStdoutBackpressure();
		});
		await session.bindExtensions({
			uiContext: createExtensionUIContext(),
			mode: "rpc",
			commandContextActions: {
				waitForIdle: () => session.waitForIdle(),
				newSession: async (options) => runtimeHost.newSession(options),
				fork: async (entryId, forkOptions) => {
					const result = await runtimeHost.fork(entryId, forkOptions);
					return { cancelled: result.cancelled };
				},
				navigateTree: async (targetId, options) => {
					const result = await session.navigateTree(targetId, {
						summarize: options?.summarize,
						customInstructions: options?.customInstructions,
						replaceInstructions: options?.replaceInstructions,
						label: options?.label,
					});
					return { cancelled: result.cancelled };
				},
				switchSession: async (sessionPath, options) => {
					return runtimeHost.switchSession(sessionPath, options);
				},
				reload: async () => {
					await session.reload();
				},
			},
			shutdownHandler: () => {
				shutdownRequested = true;
				// An idle session has no command response or agent_settled left to check the flag.
				// Check on the next tick so the requesting handler finishes first.
				setImmediate(checkShutdownRequested);
			},
			onError: (err) => {
				output({ type: "extension_error", extensionPath: err.extensionPath, event: err.event, error: err.error });
			},
		});
	};

	const registerSignalHandlers = (): void => {
		const signals: NodeJS.Signals[] = ["SIGTERM", "SIGHUP"];

		for (const signal of signals) {
			const exitCode = signal === "SIGHUP" ? 129 : 143;
			// Handlers stay registered until exit: without one, a signal during shutdown would kill
			// the process before dispose() finishes (for example a pending MCP token refresh).
			process.on(signal, () => {
				signalCount++;
				killTrackedDetachedChildren();
				if (!shuttingDown) {
					void shutdown(exitCode, signal);
				} else if (signalCount > 1) {
					// Process managers often close stdin and send SIGTERM together, so one signal
					// during shutdown is not a request to skip cleanup; a repeated one is.
					process.exit(exitCode);
				}
			});
		}
	};

	await rebindSession();
	registerSignalHandlers();

	// Handle a single command
	const handleCommand = async (command: RpcCommand): Promise<RpcResponse | undefined> => {
		const id = command.id;

		switch (command.type) {
			// =================================================================
			// Prompting
			// =================================================================

			case "prompt": {
				// Start prompt handling immediately, but emit the authoritative response only after
				// prompt preflight succeeds. Queued and immediately handled prompts also count as success.
				let preflightSucceeded = false;
				// Extension commands run inside prompt(); defer shutdown requests until it settles.
				activeCommands++;
				void session
					.prompt(command.message, {
						images: command.images,
						streamingBehavior: command.streamingBehavior,
						source: "rpc",
						preflightResult: (disposition) => {
							preflightSucceeded = true;
							output(success(id, "prompt", { disposition }));
						},
					})
					.catch((e) => {
						if (!preflightSucceeded) {
							output(error(id, "prompt", e.message));
						}
					})
					.finally(() => {
						activeCommands--;
						checkShutdownRequested();
					});
				return undefined;
			}

			case "steer": {
				const disposition = await session.steer(command.message, command.images, { source: "rpc" });
				return success(id, "steer", { disposition });
			}

			case "follow_up": {
				const disposition = await session.followUp(command.message, command.images, { source: "rpc" });
				return success(id, "follow_up", { disposition });
			}

			case "abort": {
				await session.abort();
				return success(id, "abort");
			}

			case "clear_queue": {
				return success(id, "clear_queue", session.clearQueue());
			}

			case "new_session": {
				const options = command.parentSession ? { parentSession: command.parentSession } : undefined;
				const result = await runtimeHost.newSession(options);
				return success(id, "new_session", result);
			}

			// =================================================================
			// State
			// =================================================================

			case "get_state": {
				const state: RpcSessionState = {
					model: session.model,
					thinkingLevel: session.thinkingLevel,
					isStreaming: session.isStreaming,
					isCompacting: session.isCompacting,
					steeringMode: session.steeringMode,
					followUpMode: session.followUpMode,
					sessionFile: session.sessionFile,
					sessionId: session.sessionId,
					sessionName: session.sessionName,
					cwd: session.sessionManager.getCwd(),
					autoCompactionEnabled: session.autoCompactionEnabled,
					messageCount: session.messages.length,
					pendingMessageCount: session.pendingMessageCount,
				};
				return success(id, "get_state", state);
			}

			// =================================================================
			// Model
			// =================================================================

			case "set_model": {
				const models = session.modelRuntime.getAvailableSnapshot();
				const model = models.find((m) => m.provider === command.provider && m.id === command.modelId);
				if (!model) {
					return error(id, "set_model", `Model not found: ${command.provider}/${command.modelId}`);
				}
				await session.setModel(model);
				return success(id, "set_model", model);
			}

			case "cycle_model": {
				const result = await session.cycleModel();
				if (!result) {
					return success(id, "cycle_model", null);
				}
				return success(id, "cycle_model", result);
			}

			case "get_available_models": {
				const models = session.modelRuntime.getAvailableSnapshot();
				return success(id, "get_available_models", { models });
			}

			// =================================================================
			// Thinking
			// =================================================================

			case "set_thinking_level": {
				session.setThinkingLevel(command.level);
				return success(id, "set_thinking_level");
			}

			case "cycle_thinking_level": {
				const level = session.cycleThinkingLevel();
				if (!level) {
					return success(id, "cycle_thinking_level", null);
				}
				return success(id, "cycle_thinking_level", { level });
			}

			case "get_available_thinking_levels": {
				const levels = session.getAvailableThinkingLevels();
				return success(id, "get_available_thinking_levels", { levels });
			}

			// =================================================================
			// Queue Modes
			// =================================================================

			case "set_steering_mode": {
				session.setSteeringMode(command.mode);
				return success(id, "set_steering_mode");
			}

			case "set_follow_up_mode": {
				session.setFollowUpMode(command.mode);
				return success(id, "set_follow_up_mode");
			}

			// =================================================================
			// Compaction
			// =================================================================

			case "compact": {
				const result = await session.compact(command.customInstructions);
				return success(id, "compact", result);
			}

			case "set_auto_compaction": {
				session.setAutoCompactionEnabled(command.enabled);
				return success(id, "set_auto_compaction");
			}

			// =================================================================
			// Retry
			// =================================================================

			case "set_auto_retry": {
				session.setAutoRetryEnabled(command.enabled);
				return success(id, "set_auto_retry");
			}

			case "abort_retry": {
				session.abortRetry();
				return success(id, "abort_retry");
			}

			// =================================================================
			// Bash
			// =================================================================

			case "bash": {
				const eventResult = await session.extensionRunner.emitUserBash({
					type: "user_bash",
					command: command.command,
					excludeFromContext: command.excludeFromContext ?? false,
					cwd: session.sessionManager.getCwd(),
				});

				if (eventResult?.result) {
					session.recordBashResult(command.command, eventResult.result, {
						excludeFromContext: command.excludeFromContext,
					});
					return success(id, "bash", eventResult.result);
				}

				const result = await session.executeBash(command.command, undefined, {
					excludeFromContext: command.excludeFromContext,
					id,
					operations: eventResult?.operations,
				});
				return success(id, "bash", result);
			}

			case "abort_bash": {
				session.abortBash();
				return success(id, "abort_bash");
			}

			// =================================================================
			// Session
			// =================================================================

			case "get_session_stats": {
				const stats = session.getSessionStats();
				return success(id, "get_session_stats", stats);
			}

			case "export_html": {
				const path = await session.exportToHtml(command.outputPath);
				return success(id, "export_html", { path });
			}

			case "switch_session": {
				const result = await runtimeHost.switchSession(command.sessionPath);
				return success(id, "switch_session", result);
			}

			case "fork": {
				const result = await runtimeHost.fork(command.entryId);
				return success(id, "fork", { text: result.selectedText, cancelled: result.cancelled });
			}

			case "clone": {
				const leafId = session.sessionManager.getLeafId();
				if (!leafId) {
					return error(id, "clone", "Cannot clone session: no current entry selected");
				}
				const result = await runtimeHost.fork(leafId, { position: "at" });
				return success(id, "clone", { cancelled: result.cancelled });
			}

			case "get_fork_messages": {
				const messages = session.getUserMessagesForForking();
				return success(id, "get_fork_messages", { messages });
			}

			case "get_entries": {
				const sessionManager = session.sessionManager;
				let entries = sessionManager.getEntries();
				if (command.since !== undefined) {
					const sinceIndex = entries.findIndex((e) => e.id === command.since);
					if (sinceIndex === -1) {
						return error(id, "get_entries", `Entry not found: ${command.since}`);
					}
					entries = entries.slice(sinceIndex + 1);
				}
				return success(id, "get_entries", { entries, leafId: sessionManager.getLeafId() });
			}

			case "get_tree": {
				const sessionManager = session.sessionManager;
				return success(id, "get_tree", { tree: sessionManager.getTree(), leafId: sessionManager.getLeafId() });
			}

			case "get_last_assistant_text": {
				const text = session.getLastAssistantText();
				return success(id, "get_last_assistant_text", { text });
			}

			case "set_session_name": {
				const name = command.name.trim();
				if (!name) {
					return error(id, "set_session_name", "Session name cannot be empty");
				}
				session.setSessionName(name);
				return success(id, "set_session_name");
			}

			case "list_sessions": {
				// Same sources as the interactive /resume selector.
				const sessionManager = session.sessionManager;
				const infos =
					command.scope === "all"
						? sessionManager.usesDefaultSessionDir()
							? await SessionManager.listAll()
							: await SessionManager.listAll(sessionManager.getSessionDir())
						: await SessionManager.list(sessionManager.getCwd(), sessionManager.getSessionDir());
				const sessions: RpcSessionSummary[] = infos.map(({ allMessagesText: _, created, modified, ...info }) => ({
					...info,
					created: created.toISOString(),
					modified: modified.toISOString(),
				}));
				return success(id, "list_sessions", { sessions });
			}

			case "get_themes": {
				return success(id, "get_themes", {
					setting: session.settingsManager.getTheme(),
					themes: getAvailableThemesWithPaths(),
				});
			}

			case "get_theme": {
				clientAppearance = command.appearance;
				const setting = session.settingsManager.getTheme() ?? SYSTEM_THEME_NAME;
				const name = resolveThemeSetting(setting, command.appearance) ?? SYSTEM_THEME_NAME;
				// The system theme follows the terminal's palette, which a client without a terminal does not have.
				if (name === SYSTEM_THEME_NAME) return success(id, "get_theme", { setting, name });
				return success(id, "get_theme", {
					setting,
					name,
					appearance: isLightTheme(name) ? "light" : "dark",
					colors: getResolvedThemeColors(name),
					exportColors: getThemeExportColors(name),
				});
			}

			case "set_theme": {
				const result = applyThemeSetting(command.setting);
				if (!result.success) return error(id, "set_theme", result.error ?? "Theme could not be loaded");
				return success(id, "set_theme");
			}

			case "navigate_tree": {
				// As interactive /tree: navigating stops a running response first.
				if (session.isStreaming) await session.abort();
				const result = await session.navigateTree(command.entryId, {
					summarize: command.summarize,
					customInstructions: command.customInstructions,
				});
				return success(id, "navigate_tree", {
					editorText: result.editorText,
					cancelled: result.cancelled,
					aborted: result.aborted,
				});
			}

			case "abort_branch_summary": {
				session.abortBranchSummary();
				return success(id, "abort_branch_summary");
			}

			// =================================================================
			// Messages
			// =================================================================

			case "get_messages": {
				return success(id, "get_messages", { messages: session.messages });
			}

			// =================================================================
			// Commands (available for invocation via prompt)
			// =================================================================

			case "get_commands": {
				const commands: RpcSlashCommand[] = [];

				for (const command of session.extensionRunner.getRegisteredCommands()) {
					commands.push({
						name: command.invocationName,
						description: command.description,
						source: "extension",
						sourceInfo: command.sourceInfo,
					});
				}

				for (const template of session.promptTemplates) {
					commands.push({
						name: template.name,
						description: template.description,
						source: "prompt",
						sourceInfo: template.sourceInfo,
					});
				}

				for (const skill of session.resourceLoader.getSkills().skills) {
					commands.push({
						name: `skill:${skill.name}`,
						description: skill.description,
						source: "skill",
						sourceInfo: skill.sourceInfo,
					});
				}

				return success(id, "get_commands", { commands });
			}

			default: {
				const unknownCommand = command as { type: string };
				return error(id, unknownCommand.type, `Unknown command: ${unknownCommand.type}`);
			}
		}
	};

	let detachInput = () => {};

	/** Dispose the runtime and exit. Runs once; later calls (stdin EOF after a signal) do nothing. */
	async function shutdown(exitCode = 0, signal?: NodeJS.Signals): Promise<void> {
		if (shuttingDown) return;
		shuttingDown = true;
		unsubscribe?.();
		unsubscribeBackpressure?.();
		surfaces.closeAll();
		footerData?.dispose();
		await runtimeHost.dispose();
		detachInput();
		process.stdin.pause();
		if (signal !== "SIGTERM") {
			await flushRawStdout();
		}
		// dispose() only starts killing a running `bash` command, which on Windows loses the race with
		// exit. After the last await, so it also catches a shell spawned after the abort.
		killTrackedDetachedChildren();
		process.exit(exitCode);
	}

	/**
	 * Shut down if an extension requested it and nothing still needs the process: input is attached,
	 * no command (including a prompt that has not settled) is being handled, and the session is idle.
	 * Each of those ending calls this again.
	 */
	function checkShutdownRequested(): void {
		if (!shutdownRequested || shuttingDown || !inputReady || activeCommands > 0 || !session.isIdle) return;
		void shutdown();
	}

	const handleInputLine = async (line: string) => {
		let parsed: unknown;
		try {
			parsed = JSON.parse(line);
		} catch (parseError: unknown) {
			output(
				error(
					undefined,
					"parse",
					`Failed to parse command: ${parseError instanceof Error ? parseError.message : String(parseError)}`,
				),
			);
			await waitForRawStdoutBackpressure();
			return;
		}

		// Handle extension UI responses
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			"type" in parsed &&
			parsed.type === "extension_ui_response"
		) {
			const response = parsed as RpcExtensionUIResponse;
			const pending = pendingExtensionRequests.get(response.id);
			if (pending) {
				pendingExtensionRequests.delete(response.id);
				pending.resolve(response);
			}
			return;
		}

		// Key input and size for extension surfaces
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			"type" in parsed &&
			(parsed.type === "extension_ui_surface_input" || parsed.type === "extension_ui_surface_size")
		) {
			const surfaceInput = parsed as RpcSurfaceInput;
			if (surfaceInput.type === "extension_ui_surface_input") surfaces.input(surfaceInput.id, surfaceInput.data);
			else surfaces.resize(surfaceInput.columns, surfaceInput.rows);
			return;
		}

		const command = parsed as RpcCommand;
		activeCommands++;
		try {
			let response: RpcResponse | undefined;
			try {
				response = await handleCommand(command);
			} finally {
				activeCommands--;
			}
			if (response) {
				output(response);
				await waitForRawStdoutBackpressure();
			}
			checkShutdownRequested();
		} catch (commandError: unknown) {
			output(
				error(
					command.id,
					command.type,
					commandError instanceof Error ? commandError.message : String(commandError),
				),
			);
			await waitForRawStdoutBackpressure();
		}
	};

	const onInputEnd = () => {
		void shutdown();
	};
	process.stdin.on("end", onInputEnd);

	detachInput = (() => {
		const detachJsonl = attachJsonlLineReader(process.stdin, (line) => {
			void handleInputLine(line);
		});
		return () => {
			detachJsonl();
			process.stdin.off("end", onInputEnd);
		};
	})();
	inputReady = true;
	// Handle a shutdown requested during startup (e.g. from session_start).
	checkShutdownRequested();

	// Keep process alive forever
	return new Promise(() => {});
}
