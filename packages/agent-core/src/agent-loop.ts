import { v4 as uuidv4 } from 'uuid';
import type { LLMGateway } from '@trove/llm-gateway';
import type { RiafService } from '@trove/riaf';
import type {
	AnthropicReasoning,
	BuiltinToolCallParams,
	BuiltinToolName,
	ChatMessage,
	ChatMode,
	ChatThread,
	LLMMessageUsage,
	ModelSelection,
	ModelSelectionOptions,
	OverridesOfModel,
	RawToolCallObj,
	RawToolParamsObj,
	StagingSelection,
	TerminalResolveReason,
	ToolCallParams,
	ToolMessage,
	ToolName,
	TroveSettingsState,
} from '@trove/shared-types';
import {
	approvalTypeOfBuiltinToolName,
	getErrorMessage,
	type AgentDeliverySummary,
} from '@trove/shared-types';
import { ToolsService } from './tools-service.js';
import { MessageConverter } from './message-converter.js';
import type { LlmMessageAdapter } from './llm-adapter.js';
import type { UsageMeteringService } from './usage-metering.js';
import { createNoopUsageMetering } from './usage-metering.js';
import type { RunContextBlocks } from './convert-to-llm.js';
import {
	completeRemainingPlanItems,
	findLatestPlanMessageIdx,
	generateAgentPlan,
	markPlanItemDoneForTool,
	skipRemainingPlanItems,
} from './agent-plan.js';
import { shouldSkipDuplicateFileRead, recordFileReadSize, buildRepeatFileReadHint } from './file-read-dedup.js';
import { buildRepeatEditHint, buildLargeFileEditHint, trackFileEdit } from './agent-edit-hints.js';
import {
	buildAgentTailHints,
	buildExplorationBudgetHint,
	buildRepeatReadHint,
	createReadOnlyCallCounts,
	trackReadOnlyCall,
} from './agent-read-hints.js';
import { getAgentLoopLimits } from './agent-loop-settings.js';
import { getLlmStreamStallTimeoutMs } from './agent-loop-limits.js';
import { shouldGenerateAgentPlan, shouldUseParallelReadBatching } from './light-agent.js';
import {
	buildEditCompletionHint,
	createEditCompletionTracker,
	isEditToolName,
	isMissingEditContentError,
	markInterruptedEditTool,
	markTruncatedEditTool,
	markFailedEditAttempt,
	needsEditCompletion,
	MAX_EDIT_COMPLETION_NUDGES,
	MAX_FAILED_EDIT_ATTEMPTS,
} from './agent-edit-completion-hints.js';
import {
	buildSandboxVerificationHint,
	createSandboxVerificationTracker,
	markSandboxCodeChange,
	markSandboxVerified,
	MAX_SANDBOX_VERIFICATION_NUDGES,
	needsSandboxVerification,
	type SandboxVerificationTracker,
} from './agent-verification-hints.js';
import {
	errorEditDiagnostic,
	logEditDiagnostic,
	pathForLog,
	shouldTraceEditToolCall,
	summarizeEditToolCall,
	warnEditDiagnostic,
} from './agent-edit-diagnostics.js';
import {
	clearProviderRateLimitCooldown,
	formatRateLimitCooldownMessage,
	getLLMRetryDelayMs,
	getMaxLLMRetryAttempts,
	getProviderRateLimitCooldownMs,
	isRateLimitLLMError,
	isStreamStallLLMError,
	recordProviderRateLimitHit,
	shouldForceAggressiveTrimOnRetry,
} from './llm-rate-limit.js';
import {
	buildReadToolBatch,
	discoverAdditionalReadTools,
	isReadOnlyBatchTool,
	toolCallDedupKey,
} from './parallel-read-batch.js';
import { isCompactableToolName } from './tool-result-compaction.js';
import { extractRememberIntent, isRememberOnlyMessage, MEMORY_SAVED_CONFIRMATION } from './memory-intent.js';
import { isABuiltinToolName } from './prompts.js';
import { rewriteFileContents } from './file-edits.js';
import { AgentDeliveryService } from './agent-delivery.js';

const CHAT_RETRIES = 3;
const RETRY_DELAY = 2500;

const AGENT_ANTHROPIC_OUTPUT_TOKENS = 32_768;

const isLikelyOutputTruncated = (outputTokens: number | undefined, maxOutputTokens: number): boolean => {
	if (!outputTokens || !maxOutputTokens) {
		return false;
	}
	return outputTokens >= maxOutputTokens - 32;
};

type AgentRunTokenTotals = {
	turns: number;
	totalInputTokens: number;
	totalOutputTokens: number;
	totalCacheReadTokens: number;
	totalCacheWriteTokens: number;
};

const emptyAgentRunTokenTotals = (): AgentRunTokenTotals => ({
	turns: 0,
	totalInputTokens: 0,
	totalOutputTokens: 0,
	totalCacheReadTokens: 0,
	totalCacheWriteTokens: 0,
});

const addUsageToRunTotals = (totals: AgentRunTokenTotals, usage: LLMMessageUsage | undefined): void => {
	if (!usage) {
		return;
	}
	totals.turns += 1;
	totals.totalInputTokens += usage.inputTokens;
	totals.totalOutputTokens += usage.outputTokens;
	totals.totalCacheReadTokens += usage.cacheReadTokens;
	totals.totalCacheWriteTokens += usage.cacheWriteTokens ?? 0;
};

const formatAgentRunTokenSummary = (totals: AgentRunTokenTotals): string => {
	const cacheReadRatio =
		totals.totalInputTokens > 0 ? totals.totalCacheReadTokens / totals.totalInputTokens : 0;
	return `[Trove agent token usage] turns=${totals.turns} input=${totals.totalInputTokens} output=${totals.totalOutputTokens} cache_read=${totals.totalCacheReadTokens} cache_read_ratio=${cacheReadRatio.toFixed(3)}`;
};

type ToolCallLoopResult = {
	awaitingUserApproval?: boolean;
	interrupted?: boolean;
	status?: 'ok' | 'error' | 'invalid_params';
};

type AgentStreamPhase = 'idle' | 'llm' | 'tool' | 'awaiting_user' | null;

type LlmStreamInfo = {
	displayContentSoFar: string;
	reasoningSoFar: string;
	toolCallSoFar: RawToolCallObj | null;
};

type PendingToolApproval = ToolMessage<ToolName> & { type: 'tool_request' };

const timeout = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

export type AgentStreamState =
	| { type: 'idle' }
	| { type: 'llm'; requestId: string }
	| { type: 'tool'; toolName: ToolName; toolId: string }
	| { type: 'awaiting_user'; approvalType: 'edits' | 'terminal' | 'MCP tools' };

export type AgentCallbacks = {
	onStateChange: (thread: ChatThread) => void;
	onStreamStateChange: (state: AgentStreamState) => void;
	onIdleStatusChange: (status: { title: string; detail?: string } | null) => void;
	onDeliveryChange: (delivery: AgentDeliverySummary | null) => void;
	onError: (error: string) => void;
	onApprovalRequired: (toolName: ToolName, toolId: string, description: string) => Promise<void>;
};

export class AgentLoop {
	readonly id: string;

	private thread: ChatThread;
	private settings: TroveSettingsState;
	private toolsService: ToolsService;
	private messageConverter: MessageConverter;
	private llmAdapter: LlmMessageAdapter;
	private callbacks: AgentCallbacks;
	private riafService: RiafService | undefined;
	private usageMetering: UsageMeteringService;
	private deliveryService: AgentDeliveryService;
	private filesChangedThisRun = new Set<string>();

	private currentRequestId: string | null = null;
	private isCancelled = false;
	private isRunningAgent = false;
	private interruptedWhenIdle = false;
	private streamPhase: AgentStreamPhase = null;
	private llmStreamInfo: LlmStreamInfo | null = null;
	private contextWasTrimmed = false;
	private toolInterrupt: (() => void) | null = null;
	private pendingToolApproval: PendingToolApproval | null = null;
	private pendingApprovalType: 'edits' | 'terminal' | 'MCP tools' = 'edits';

	private readonly toolErrMsgs = {
		rejected: 'Tool call was rejected by the user.',
		interrupted: 'Tool call was interrupted by the user.',
		errWhenStringifying: (error: unknown) =>
			`Tool call succeeded, but there was an error stringifying the output.\n${getErrorMessage(error)}`,
	};

	constructor(opts: {
		id?: string;
		thread?: ChatThread;
		settings: TroveSettingsState;
		llmGateway: LLMGateway;
		toolsService: ToolsService;
		messageConverter: MessageConverter;
		llmAdapter: LlmMessageAdapter;
		callbacks: AgentCallbacks;
		riafService?: RiafService;
		usageMetering?: UsageMeteringService;
		deliveryService: AgentDeliveryService;
	}) {
		this.id = opts.id ?? uuidv4();
		this.thread = opts.thread ?? {
			id: this.id,
			displayName: null,
			messages: [],
			createdAt: Date.now(),
			updatedAt: Date.now(),
		};
		this.settings = opts.settings;
		void opts.llmGateway;
		this.toolsService = opts.toolsService;
		this.messageConverter = opts.messageConverter;
		this.llmAdapter = opts.llmAdapter;
		this.callbacks = opts.callbacks;
		this.riafService = opts.riafService;
		this.usageMetering = opts.usageMetering ?? createNoopUsageMetering();
		this.deliveryService = opts.deliveryService;
		this.deliveryService.setOnChange((delivery) => {
			this.callbacks.onDeliveryChange(delivery);
		});
	}

	get currentThread(): ChatThread {
		return this.thread;
	}

	updateSettings(settings: TroveSettingsState): void {
		this.settings = settings;
		this.toolsService.updateSettings(settings);
	}

	mergeWorkspaceRoots(paths: string[]): void {
		this.toolsService.mergeWorkspaceRoots(paths);
	}

	async rewindToCheckpoint(checkpointIdx: number): Promise<void> {
		this.cancel();
		const checkpoint = this.thread.messages[checkpointIdx];
		if (!checkpoint || checkpoint.role !== 'checkpoint') {
			throw new Error(`Invalid checkpoint index: ${checkpointIdx}`);
		}

		for (const [filePath, content] of Object.entries(checkpoint.fileSnapshotsOfPath)) {
			if (content !== undefined) {
				await rewriteFileContents(filePath, content);
			}
		}

		this.thread = {
			...this.thread,
			messages: this.thread.messages.slice(0, checkpointIdx + 1),
			updatedAt: Date.now(),
		};
		this.pendingToolApproval = null;
		this.callbacks.onStateChange(this.thread);
		this.callbacks.onStreamStateChange({ type: 'idle' });
		this.callbacks.onIdleStatusChange(null);
	}

	private _showError(error: string): void {
		this._appendMessage({
			role: 'assistant',
			displayContent: error,
			reasoning: '',
			anthropicReasoning: null,
		});
		this.callbacks.onError(error);
	}

	async sendMessage(content: string, stagingSelections?: unknown[]): Promise<void> {
		if (this.isRunningAgent) {
			return;
		}

		this.isCancelled = false;
		this.interruptedWhenIdle = false;

		const rememberFact = extractRememberIntent(content);
		if (rememberFact && this.riafService) {
			try {
				await this.riafService.appendToUserMemory(rememberFact);
				if (isRememberOnlyMessage(content)) {
					this._appendMessage({
						role: 'assistant',
						displayContent: MEMORY_SAVED_CONFIRMATION,
						reasoning: '',
						anthropicReasoning: null,
					});
					return;
				}
			} catch (err) {
				this._showError(`Could not save to Trove memory: ${getErrorMessage(err)}`);
			}
		}

		this._appendMessage({
			role: 'user',
			content,
			displayContent: content,
			stagingSelections: (stagingSelections as StagingSelection[] | undefined) ?? null,
		});

		await this._runChatAgent({});
	}

	cancel(): void {
		this.isCancelled = true;
		this.interruptedWhenIdle = true;

		if (this.currentRequestId) {
			this.llmAdapter.abort(this.currentRequestId);
			this.currentRequestId = null;
		}

		if (this.streamPhase === 'llm' && this.llmStreamInfo) {
			const { displayContentSoFar, reasoningSoFar, toolCallSoFar } = this.llmStreamInfo;
			this._appendMessage({
				role: 'assistant',
				displayContent: displayContentSoFar,
				reasoning: reasoningSoFar,
				anthropicReasoning: null,
			});
			if (toolCallSoFar) {
				this._appendMessage({
					role: 'interrupted_streaming_tool',
					name: toolCallSoFar.name,
					mcpServerName: undefined,
				});
			}
		} else if (this.streamPhase === 'tool' && this.toolInterrupt) {
			this.toolInterrupt();
		} else if (this.streamPhase === 'awaiting_user') {
			this.rejectPendingTool();
		}

		this._skipRemainingPlanItems();
		this._finishRun(null);
	}

	clearDelivery(): void {
		this.deliveryService.clearDelivery(this.thread.id);
	}

	async approvePendingTool(): Promise<void> {
		if (!this.pendingToolApproval) {
			return;
		}
		const callThisToolFirst = this.pendingToolApproval;
		this.pendingToolApproval = null;
		this.isCancelled = false;
		this.interruptedWhenIdle = false;
		await this._runChatAgent({ callThisToolFirst });
	}

	rejectPendingTool(): void {
		if (!this.pendingToolApproval) {
			const lastMsg = this.thread.messages[this.thread.messages.length - 1];
			if (!(lastMsg?.role === 'tool' && lastMsg.type === 'tool_request')) {
				return;
			}
			this._rejectToolMessage(lastMsg as PendingToolApproval);
			this._finishRun(null);
			return;
		}

		this._rejectToolMessage(this.pendingToolApproval);
		this.pendingToolApproval = null;
		this._finishRun(null);
	}

	private _currentModelSelectionProps(): {
		modelSelection: ModelSelection | null;
		modelSelectionOptions: ModelSelectionOptions | undefined;
	} {
		const modelSelection = this.settings.modelSelectionOfFeature.Chat ?? null;
		const modelSelectionOptions = modelSelection
			? this.settings.optionsOfModelSelection.Chat?.[modelSelection.providerName]?.[modelSelection.modelName]
			: undefined;
		return { modelSelection, modelSelectionOptions };
	}

	private _appendMessage(msg: ChatMessage): void {
		this.thread = {
			...this.thread,
			messages: [...this.thread.messages, msg],
			updatedAt: Date.now(),
		};
		this.callbacks.onStateChange(this.thread);
	}

	private _editMessageAt(messageIdx: number, newMessage: ChatMessage): void {
		this.thread = {
			...this.thread,
			messages: [
				...this.thread.messages.slice(0, messageIdx),
				newMessage,
				...this.thread.messages.slice(messageIdx + 1),
			],
			updatedAt: Date.now(),
		};
		this.callbacks.onStateChange(this.thread);
	}

	private _swapOutStreamingToolWithResult(tool: ChatMessage & { role: 'tool' }): boolean {
		const messages = this.thread.messages;
		if (tool.id) {
			for (let i = messages.length - 1; i >= 0; i--) {
				const msg = messages[i];
				if (msg.role === 'tool' && msg.id === tool.id && msg.type !== 'invalid_params') {
					this._editMessageAt(i, tool);
					return true;
				}
			}
		}

		const lastMsg = messages[messages.length - 1];
		if (lastMsg?.role === 'tool' && lastMsg.type !== 'invalid_params') {
			this._editMessageAt(messages.length - 1, tool);
			return true;
		}
		return false;
	}

	private _updateLatestTool(tool: ChatMessage & { role: 'tool' }, opts?: { batchInsert?: boolean }): void {
		if (opts?.batchInsert && tool.type === 'running_now') {
			this._appendMessage(tool);
			return;
		}
		if (this._swapOutStreamingToolWithResult(tool)) {
			return;
		}
		this._appendMessage(tool);
	}

	private _setIdleStatus(title: string, detail?: string): void {
		this.streamPhase = 'idle';
		this.callbacks.onStreamStateChange({ type: 'idle' });
		this.callbacks.onIdleStatusChange({ title, detail });
	}

	private _setStreamStateLlm(requestId: string): void {
		this.streamPhase = 'llm';
		this.currentRequestId = requestId;
		this.callbacks.onStreamStateChange({ type: 'llm', requestId });
	}

	private _setStreamStateTool(toolName: ToolName, toolId: string): void {
		this.streamPhase = 'tool';
		this.callbacks.onStreamStateChange({ type: 'tool', toolName, toolId });
	}

	private _setStreamStateAwaitingUser(approvalType: 'edits' | 'terminal' | 'MCP tools'): void {
		this.streamPhase = 'awaiting_user';
		this.pendingApprovalType = approvalType;
		this.callbacks.onStreamStateChange({ type: 'awaiting_user', approvalType });
		this.callbacks.onIdleStatusChange(null);
	}

	private _finishRun(awaitingUser: 'awaiting_user' | null): void {
		this.isRunningAgent = false;
		this.currentRequestId = null;
		this.llmStreamInfo = null;
		this.toolInterrupt = null;

		if (awaitingUser) {
			this._setStreamStateAwaitingUser(this.pendingApprovalType);
			return;
		}

		this.streamPhase = null;
		this.callbacks.onIdleStatusChange(null);
		this.callbacks.onStreamStateChange({ type: 'idle' });
	}

	private _trackFileChangeForDelivery(toolName: ToolName, toolParams: ToolCallParams<ToolName>): void {
		if (toolName === 'edit_file' || toolName === 'rewrite_file') {
			const filePath = (toolParams as { path: string }).path;
			this.filesChangedThisRun.add(filePath);
		} else if (toolName === 'create_file_or_folder') {
			const createParams = toolParams as unknown as BuiltinToolCallParams['create_file_or_folder'];
			if (!createParams.isFolder) {
				this.filesChangedThisRun.add(createParams.path);
			}
		}
	}

	private _finalizeDeliveryAtEndOfRun(): void {
		const threadId = this.thread.id;
		const filesChanged = [...this.filesChangedThisRun];
		const pendingDiffCount = filesChanged.length;

		if (pendingDiffCount >= 1) {
			this.deliveryService.setPendingDiffs(threadId, pendingDiffCount, filesChanged);
		}

		this.deliveryService.finalizeDelivery(threadId);

		const nextSteps = this.deliveryService.getNextStepsMessage(threadId);
		if (nextSteps) {
			this._appendMessage({
				role: 'assistant',
				displayContent: nextSteps,
				reasoning: '',
				anthropicReasoning: null,
			});
		}
	}

	private _markPlanItemDone(toolName: ToolName, toolParams: ToolCallParams<ToolName>): void {
		const planIdx = findLatestPlanMessageIdx(this.thread.messages);
		if (planIdx === -1) {
			return;
		}
		const planMessage = this.thread.messages[planIdx];
		if (planMessage.role !== 'plan') {
			return;
		}
		this._editMessageAt(planIdx, markPlanItemDoneForTool(planMessage, toolName, toolParams));
	}

	private _skipRemainingPlanItems(): void {
		const planIdx = findLatestPlanMessageIdx(this.thread.messages);
		if (planIdx === -1) {
			return;
		}
		const planMessage = this.thread.messages[planIdx];
		if (planMessage.role !== 'plan') {
			return;
		}
		if (!planMessage.items.some((item) => item.status === 'pending')) {
			return;
		}
		this._editMessageAt(planIdx, skipRemainingPlanItems(planMessage));
	}

	private _completeRemainingPlanItems(): void {
		const planIdx = findLatestPlanMessageIdx(this.thread.messages);
		if (planIdx === -1) {
			return;
		}
		const planMessage = this.thread.messages[planIdx];
		if (planMessage.role !== 'plan') {
			return;
		}
		if (!planMessage.items.some((item) => item.status === 'pending')) {
			return;
		}
		this._editMessageAt(planIdx, completeRemainingPlanItems(planMessage));
	}

	private _rejectToolMessage(lastMsg: PendingToolApproval): void {
		const { name, id, rawParams, params, mcpServerName } = lastMsg;
		this._updateLatestTool({
			role: 'tool',
			type: 'rejected',
			params,
			name,
			content: this.toolErrMsgs.rejected,
			result: null,
			id,
			rawParams,
			mcpServerName,
		});
	}

	private _runToolCall = async (
		toolName: ToolName,
		toolId: string,
		mcpServerName: string | undefined,
		opts: ({ preapproved: true; unvalidatedToolParams: RawToolParamsObj; validatedParams: ToolCallParams<ToolName> } | { preapproved: false; unvalidatedToolParams: RawToolParamsObj }) & {
			batchInsert?: boolean;
			fileEditCounts?: Map<string, number>;
			readOnlyCallCounts?: ReturnType<typeof createReadOnlyCallCounts>;
			sandboxVerificationTracker?: SandboxVerificationTracker;
			editCompletionTracker?: ReturnType<typeof createEditCompletionTracker>;
		},
	): Promise<ToolCallLoopResult> => {
		let toolParams!: ToolCallParams<BuiltinToolName>;
		let toolResult: unknown;
		let toolResultStr: string | undefined;

		const isBuiltInTool = isABuiltinToolName(toolName);

		if (!isBuiltInTool) {
			this._updateLatestTool(
				{
					role: 'tool',
					type: 'tool_error',
					params: opts.unvalidatedToolParams,
					result: 'MCP tools are not supported in this environment.',
					name: toolName,
					content: 'MCP tools are not supported in this environment.',
					id: toolId,
					rawParams: opts.unvalidatedToolParams,
					mcpServerName,
				},
				{ batchInsert: opts.batchInsert },
			);
			return { status: 'error' };
		}

		if (!opts.preapproved) {
			try {
				toolParams = this.toolsService.validateParams[toolName](opts.unvalidatedToolParams);
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      console.error(`[Trove tool] ${toolName} failed:`, errorMessage);
				if (isEditToolName(toolName)) {
					errorEditDiagnostic('tool_validate_fail', {
						toolName,
						toolId,
						error: errorMessage,
						rawParamKeys: Object.keys(opts.unvalidatedToolParams).join(','),
					});
				}
				this._appendMessage({
					role: 'tool',
					type: 'invalid_params',
					rawParams: opts.unvalidatedToolParams,
					result: null,
					name: toolName,
					content: errorMessage,
					id: toolId,
					mcpServerName,
				});
				if (isEditToolName(toolName) && opts.editCompletionTracker) {
					markFailedEditAttempt(opts.editCompletionTracker);
				}
				return { status: 'invalid_params' };
			}

			if (isEditToolName(toolName)) {
				logEditDiagnostic('tool_validate_ok', {
					toolName,
					toolId,
					uri: pathForLog((toolParams as { path?: string }).path),
				});
			}

			const approvalType = approvalTypeOfBuiltinToolName[toolName];
			if (approvalType) {
				const autoApprove = this.settings.globalSettings.autoApprove[approvalType];
				this._appendMessage({
					role: 'tool',
					type: 'tool_request',
					content: '(Awaiting user permission...)',
					result: null,
					name: toolName,
					params: toolParams,
					id: toolId,
					rawParams: opts.unvalidatedToolParams,
					mcpServerName,
				} as ChatMessage & { role: 'tool' });

				if (!autoApprove) {
					if (isEditToolName(toolName)) {
						warnEditDiagnostic('tool_approval_blocked', { toolName, toolId, approvalType });
					}
					this.pendingToolApproval = {
						role: 'tool',
						type: 'tool_request',
						content: '(Awaiting user permission...)',
						result: null,
						name: toolName,
						params: toolParams as unknown as ToolCallParams<ToolName>,
						id: toolId,
						rawParams: opts.unvalidatedToolParams,
						mcpServerName,
					} as PendingToolApproval;
					this.pendingApprovalType = approvalType;
					void this.callbacks.onApprovalRequired(
						toolName,
						toolId,
						`${toolName}: ${JSON.stringify(toolParams)}`,
					);
					return { awaitingUserApproval: true };
				}
			}
		} else {
			toolParams = opts.validatedParams as ToolCallParams<BuiltinToolName>;
		}

		let skippedFileReadMessage: string | undefined;
		if (toolName === 'read_file' && opts.readOnlyCallCounts) {
			const readParams = toolParams as BuiltinToolCallParams['read_file'];
			const skip = shouldSkipDuplicateFileRead(
				opts.readOnlyCallCounts.fileReads,
				readParams.path,
				readParams.startLine,
				readParams.endLine,
			);
			if (skip.skip) {
				const cached = this.toolsService.readFileFromCache(readParams);
				skippedFileReadMessage =
					cached ??
					`${skip.message}\n\n(Cached content unavailable — use the earlier read_file result in this thread.)`;
			}
		}

		if (opts.readOnlyCallCounts) {
			trackReadOnlyCall(opts.readOnlyCallCounts, toolName, opts.unvalidatedToolParams);
		}

		const runningTool = {
			role: 'tool',
			type: 'running_now',
			name: toolName,
			params: toolParams,
			content:
				toolName === 'run_command' || toolName === 'run_persistent_command'
					? '(starting terminal sandbox…)'
					: '(value not received yet...)',
			result: null,
			id: toolId,
			rawParams: opts.unvalidatedToolParams,
			mcpServerName,
		} as const;
		this._updateLatestTool(runningTool as ChatMessage & { role: 'tool' }, { batchInsert: opts.batchInsert });

		if (isEditToolName(toolName)) {
			logEditDiagnostic('tool_dispatch', {
				toolName,
				toolId,
				uri: pathForLog((toolParams as { path?: string }).path),
			});
		}

		this._setStreamStateTool(toolName, toolId);

		let interrupted = false;
		let resolveInterruptor: (r: () => void) => void = () => {};
		const interruptorPromise = new Promise<() => void>((res) => {
			resolveInterruptor = res;
		});
		let editCheckpointSnapshot: Record<string, string | undefined> | null = null;
		const isTerminalTool =
			toolName === 'run_command' || toolName === 'run_persistent_command';

		try {
			if (skippedFileReadMessage !== undefined) {
				resolveInterruptor(() => {});
			} else {
				if (toolName === 'edit_file' || toolName === 'rewrite_file') {
					const editPath = (toolParams as { path: string }).path;
					editCheckpointSnapshot = {
						[editPath]: await this.toolsService.readFileSnapshot(editPath),
					};
				} else if (toolName === 'create_file_or_folder') {
					const createParams = toolParams as BuiltinToolCallParams['create_file_or_folder'];
					if (!createParams.isFolder) {
						editCheckpointSnapshot = { [createParams.path]: undefined };
					}
				}

				const callPromise = this.toolsService.callTool[toolName](toolParams as never);

				if (isTerminalTool) {
					this.toolsService.setLiveTerminalOutputHandler((cmd, output) => {
						this.deliveryService.handleLiveTerminalOutput(this.thread.id, cmd, output);
					});
					callPromise
						.then(({ interruptTool }) => {
							resolveInterruptor(() => {
								interrupted = true;
								interruptTool?.();
							});
						})
						.catch(() => {
							resolveInterruptor(() => {});
						});
				}

				const { result, interruptTool } = await callPromise;
				if (toolName !== 'run_command' && toolName !== 'run_persistent_command') {
					resolveInterruptor(() => {
						interrupted = true;
						interruptTool?.();
					});
				}

				toolResult = await result;
			}

			void interruptorPromise.then((interrupt) => {
				this.toolInterrupt = interrupt;
			});

			if (interrupted || this.isCancelled) {
				return { interrupted: true };
			}
		} catch (error) {
			resolveInterruptor(() => {});
			if (interrupted || this.isCancelled) {
				return { interrupted: true };
			}

			const errorMessage = getErrorMessage(error);
			if (isEditToolName(toolName)) {
				errorEditDiagnostic('tool_execute_error', { toolName, toolId, error: errorMessage });
			}
			if (isEditToolName(toolName) && opts.editCompletionTracker) {
				markFailedEditAttempt(opts.editCompletionTracker);
			}
			this._updateLatestTool(
				{
					role: 'tool',
					type: 'tool_error',
					params: toolParams as unknown as RawToolParamsObj,
					result: errorMessage,
					name: toolName,
					content: errorMessage,
					id: toolId,
					rawParams: opts.unvalidatedToolParams,
					mcpServerName,
				} as ChatMessage & { role: 'tool' },
				{ batchInsert: opts.batchInsert },
			);
			return { status: 'error' };
		} finally {
			if (isTerminalTool) {
				this.toolsService.setLiveTerminalOutputHandler(null);
			}
			this.toolInterrupt = null;
		}

		try {
			if (skippedFileReadMessage !== undefined) {
				toolResultStr = skippedFileReadMessage;
			} else {
				toolResultStr = this.toolsService.stringOfResult[toolName](toolParams as never, toolResult as never);
			}
		} catch (error) {
			const errorMessage = this.toolErrMsgs.errWhenStringifying(error);
			this._updateLatestTool(
				{
					role: 'tool',
					type: 'tool_error',
					params: toolParams as unknown as RawToolParamsObj,
					result: errorMessage,
					name: toolName,
					content: errorMessage,
					id: toolId,
					rawParams: opts.unvalidatedToolParams,
					mcpServerName,
				} as ChatMessage & { role: 'tool' },
				{ batchInsert: opts.batchInsert },
			);
			return { status: 'error' };
		}

		this._updateLatestTool(
			{
				role: 'tool',
				type: 'success',
				params: toolParams,
				result:
					skippedFileReadMessage !== undefined
						? { fileContents: '', totalFileLen: 0, totalNumLines: 0, hasNextPage: false }
						: toolResult,
				name: toolName,
				content: toolResultStr!,
				id: toolId,
				rawParams: opts.unvalidatedToolParams,
				mcpServerName,
				compactable: isCompactableToolName(toolName),
			} as ChatMessage & { role: 'tool' },
			{ batchInsert: opts.batchInsert },
		);

		if (toolName === 'read_file' && opts.readOnlyCallCounts && toolResult && typeof toolResult === 'object' && 'totalFileLen' in toolResult) {
			const readParams = toolParams as BuiltinToolCallParams['read_file'];
			recordFileReadSize(opts.readOnlyCallCounts.fileReads, readParams.path, (toolResult as { totalFileLen: number }).totalFileLen);
		}

		if (isEditToolName(toolName)) {
			logEditDiagnostic('tool_execute_done', {
				toolName,
				toolId,
				uri: pathForLog((toolParams as { path?: string }).path),
			});
		}

		this._markPlanItemDone(toolName, toolParams as unknown as ToolCallParams<ToolName>);

		if (opts.fileEditCounts && (toolName === 'edit_file' || toolName === 'rewrite_file')) {
			trackFileEdit(opts.fileEditCounts, toolName, toolParams as Record<string, unknown>);
			this._trackFileChangeForDelivery(toolName, toolParams as unknown as ToolCallParams<ToolName>);
			if (opts.editCompletionTracker) {
				opts.editCompletionTracker.failedEditAttempts = 0;
			}
			if (opts.sandboxVerificationTracker) {
				markSandboxCodeChange(opts.sandboxVerificationTracker);
			}
		} else if (opts.sandboxVerificationTracker && toolName === 'create_file_or_folder') {
			const createParams = toolParams as BuiltinToolCallParams['create_file_or_folder'];
			if (!createParams.isFolder) {
				markSandboxCodeChange(opts.sandboxVerificationTracker);
				this._trackFileChangeForDelivery(toolName, toolParams as unknown as ToolCallParams<ToolName>);
			}
		}

		if (editCheckpointSnapshot) {
			this._appendMessage({
				role: 'checkpoint',
				type: 'tool_edit',
				fileSnapshotsOfPath: editCheckpointSnapshot,
			});
		}

		if (toolName === 'run_command') {
			const runParams = toolParams as BuiltinToolCallParams['run_command'];
			const runResult = toolResult as unknown as {
				result: string;
				resolveReason: TerminalResolveReason;
				autoPersistentTerminalId?: string;
			};
			if (opts.sandboxVerificationTracker) {
				markSandboxVerified(
					opts.sandboxVerificationTracker,
					runParams.command,
					runResult.result,
					runResult.resolveReason,
				);
			}
			await this.deliveryService.handleTerminalToolResult(
				this.thread.id,
				'run_command',
				runParams,
				runResult,
			);
		} else if (toolName === 'run_persistent_command') {
			const runParams = toolParams as BuiltinToolCallParams['run_persistent_command'];
			const runResult = toolResult as unknown as { result: string; resolveReason: TerminalResolveReason };
			if (opts.sandboxVerificationTracker) {
				markSandboxVerified(
					opts.sandboxVerificationTracker,
					runParams.command,
					runResult.result,
					runResult.resolveReason,
				);
			}
			await this.deliveryService.handleTerminalToolResult(
				this.thread.id,
				'run_persistent_command',
				runParams,
				runResult,
			);
		}

		return { status: 'ok' };
	};

	private async _runReadOnlyToolBatch(opts: {
		primaryToolCall: RawToolCallObj;
		chatMode: ChatMode;
		modelSelection: ModelSelection | null;
		modelSelectionOptions: ModelSelectionOptions | undefined;
		overridesOfModel: OverridesOfModel | undefined;
		chatMessages: ChatMessage[];
		readOnlyCallCounts?: ReturnType<typeof createReadOnlyCallCounts>;
	}): Promise<ToolCallLoopResult> {
		if (!opts.modelSelection) {
			return this._runToolCall(opts.primaryToolCall.name, opts.primaryToolCall.id, undefined, {
				preapproved: false,
				unvalidatedToolParams: opts.primaryToolCall.rawParams,
				readOnlyCallCounts: opts.readOnlyCallCounts,
			});
		}

		let additional: RawToolCallObj[] = [];
		try {
			this._setIdleStatus(
				'Planning parallel reads',
				'Checking whether additional read-only tools should run together',
			);
			additional = await discoverAdditionalReadTools({
				llmMessageService: this.llmAdapter,
				convertToLLMMessageService: this.messageConverter,
				modelSelection: opts.modelSelection,
				modelSelectionOptions: opts.modelSelectionOptions,
				overridesOfModel: opts.overridesOfModel,
				chatMode: opts.chatMode,
				primaryToolCall: opts.primaryToolCall,
				recentMessages: opts.chatMessages,
				excludeKeys: new Set([toolCallDedupKey(opts.primaryToolCall.name, opts.primaryToolCall.rawParams)]),
			});
		} catch {
			additional = [];
		}

		const batch = buildReadToolBatch(opts.primaryToolCall, additional);
		const useBatchInsert = batch.length > 1;

		const results = await Promise.all(
			batch.map((toolCall) =>
				this._runToolCall(toolCall.name, toolCall.id, undefined, {
					preapproved: false,
					unvalidatedToolParams: toolCall.rawParams,
					batchInsert: useBatchInsert,
					readOnlyCallCounts: opts.readOnlyCallCounts,
				}),
			),
		);

		if (results.some((r) => r.interrupted)) {
			return { interrupted: true };
		}
		if (results.some((r) => r.awaitingUserApproval)) {
			return { awaitingUserApproval: true };
		}
		if (results.some((r) => r.status === 'error' || r.status === 'invalid_params')) {
			return { status: 'error' };
		}
		return { status: 'ok' };
	}

	private async _runChatAgent(opts: {
		callThisToolFirst?: PendingToolApproval;
	}): Promise<void> {
		const { modelSelection, modelSelectionOptions } = this._currentModelSelectionProps();
		const { chatMode } = this.settings.globalSettings;
		const { overridesOfModel } = this.settings;
		const agentLoopLimits = getAgentLoopLimits(this.settings.globalSettings);

		this.isRunningAgent = true;
		this.interruptedWhenIdle = false;
		this.filesChangedThisRun = new Set();

		let nMessagesSent = 0;
		let shouldSendAnotherMessage = true;
		let isRunningWhenEnd: 'awaiting_user' | undefined;
		const runTokenTotals = emptyAgentRunTokenTotals();
		const fileEditCounts = new Map<string, number>();
		const readOnlyCallCounts = createReadOnlyCallCounts();
		const sandboxVerificationTracker = createSandboxVerificationTracker();
		const editCompletionTracker = createEditCompletionTracker();
		let sandboxVerificationHint = '';
		let editCompletionHint = '';
		let lastLlmOutputTokens: number | undefined;
		let consecutiveToolFails = 0;

		let repoProfile = null;
		if (this.riafService && this.toolsService.workspaceRoots[0]) {
			try {
				repoProfile = await this.riafService.getProfile(this.toolsService.workspaceRoots[0]);
			} catch {
				repoProfile = null;
			}
		}

		try {
			if (!modelSelection) {
				this._showError(
					'No chat model is configured. Open Settings → Models to select a chat model.',
				);
				this._finishRun(null);
				return;
			}

			if (opts.callThisToolFirst) {
				const { interrupted } = await this._runToolCall(
					opts.callThisToolFirst.name,
					opts.callThisToolFirst.id,
					opts.callThisToolFirst.mcpServerName,
					{
						preapproved: true,
						unvalidatedToolParams: opts.callThisToolFirst.rawParams,
						validatedParams: opts.callThisToolFirst.params,
						fileEditCounts,
						readOnlyCallCounts,
						sandboxVerificationTracker,
						editCompletionTracker,
					},
				);
				if (interrupted) {
					this._finishRun(null);
					return;
				}
			}

			this._setIdleStatus('Starting agent', `${chatMode} mode`);

			if (chatMode === 'agent' && modelSelection && shouldGenerateAgentPlan(this.settings.globalSettings)) {
				this._setIdleStatus('Generating plan', 'Asking the model to outline next steps');
				const chatMessages = this.thread.messages;
				const plan = await generateAgentPlan({
					llmMessageService: this.llmAdapter,
					convertToLLMMessageService: this.messageConverter,
					modelSelection,
					modelSelectionOptions,
					overridesOfModel,
					chatMode,
					chatMessages,
					threadId: this.id,
					usageMeteringService: this.usageMetering,
				});
				if (plan) {
					this._appendMessage(plan);
				}
			}

			let precomputedRunContext: RunContextBlocks | undefined;
			if (modelSelection) {
				this._setIdleStatus('Building workspace context', 'Loading directory tree, rules, and memory');
				precomputedRunContext = await this.messageConverter.buildRunContext({ chatMode, modelSelection });
			}

			while (shouldSendAnotherMessage) {
				if (this.isCancelled) {
					this._finishRun(null);
					return;
				}

				shouldSendAnotherMessage = false;
				isRunningWhenEnd = undefined;
				nMessagesSent += 1;

				if (nMessagesSent > agentLoopLimits.maxAgentIterations) {
					this._appendMessage({
						role: 'assistant',
						displayContent: `Stopped after ${agentLoopLimits.maxAgentIterations} agent steps. Ask me to continue if you need more work done.`,
						reasoning: '',
						anthropicReasoning: null,
					});
					break;
				}

				this._setIdleStatus(
					'Preparing model call',
					nMessagesSent > 1
						? `Agent turn ${nMessagesSent} · assembling conversation history`
						: 'Assembling conversation history',
				);

				const chatMessages = this.thread.messages;
				const globalSettings = this.settings.globalSettings;
				const agentTailHints = buildAgentTailHints({
					repeatEditHint: buildRepeatEditHint(fileEditCounts),
					repeatReadHint: buildRepeatReadHint(readOnlyCallCounts),
					repeatFileReadHint: buildRepeatFileReadHint(readOnlyCallCounts.fileReads),
					largeFileEditHint: chatMode === 'agent' ? buildLargeFileEditHint(readOnlyCallCounts.fileReads) : '',
					explorationBudgetHint: buildExplorationBudgetHint(
						readOnlyCallCounts,
						agentLoopLimits.maxReadOnlyCalls,
						globalSettings,
					),
					sandboxVerificationHint,
					editCompletionHint,
				});
				sandboxVerificationHint = '';
				editCompletionHint = '';

				let messages: Awaited<ReturnType<MessageConverter['prepareLLMChatMessages']>>['messages'] = [];
				let separateSystemMessage: string | undefined;
				let volatileSystemMessage: string | undefined;
				let contextWasTrimmed = false;

				const prepareMessagesForTurn = async (forceAggressiveTrim?: boolean) => {
					const prepared = await this.messageConverter.prepareLLMChatMessages({
						chatMessages: this.thread.messages,
						modelSelection,
						chatMode,
						precomputedRunContext,
						agentTailHints,
						forceAggressiveTrim: forceAggressiveTrim || (chatMode === 'agent' && nMessagesSent > 2),
					});
					messages = prepared.messages;
					separateSystemMessage = prepared.separateSystemMessage;
					volatileSystemMessage = prepared.volatileSystemMessage;
					contextWasTrimmed = prepared.contextWasTrimmed;
					this.contextWasTrimmed = contextWasTrimmed;
				};
				await prepareMessagesForTurn();

				if (modelSelection) {
					const cooldownMs = getProviderRateLimitCooldownMs(modelSelection.providerName, modelSelection.modelName);
					if (cooldownMs > 0) {
						this._showError(formatRateLimitCooldownMessage(cooldownMs));
						break;
					}
				}

				if (this.interruptedWhenIdle || this.isCancelled) {
					this._finishRun(null);
					return;
				}

				const budgetUSD = this.usageMetering.getBudgetLimitUSD();
				if (budgetUSD !== null) {
					const spent = this.usageMetering.getSession().totalCostUSD;
					if (spent >= budgetUSD) {
						this._showError(
							`Budget of $${budgetUSD.toFixed(2)} reached ($${spent.toFixed(4)} spent). Reset in Settings → Usage.`,
						);
						break;
					}
				}

				let shouldRetryLLM = true;
				let nAttempts = 0;

				while (shouldRetryLLM) {
					if (this.isCancelled) {
						this._finishRun(null);
						return;
					}

					shouldRetryLLM = false;
					nAttempts += 1;

					type ResTypes =
						| {
								type: 'llmDone';
								toolCall?: RawToolCallObj;
								info: {
									fullText: string;
									fullReasoning: string;
									anthropicReasoning: AnthropicReasoning[] | null;
								};
						  }
						| { type: 'llmError'; error?: { message: string; fullError: Error | null } }
						| { type: 'llmAborted' };

					let resolveMessage!: (res: ResTypes) => void;
					const messageIsDonePromise = new Promise<ResTypes>((res) => {
						resolveMessage = res;
					});
					let stallTimer: ReturnType<typeof setTimeout> | undefined;
					let messageResolved = false;
					let editStreamStarted = false;

					const resolveMessageOnce = (res: ResTypes) => {
						if (messageResolved) {
							return;
						}
						messageResolved = true;
						if (stallTimer) {
							clearTimeout(stallTimer);
						}
						resolveMessage(res);
					};

					const resetStallTimer = () => {
						if (stallTimer) {
							clearTimeout(stallTimer);
						}
						const stallTimeoutMs = getLlmStreamStallTimeoutMs(
							agentLoopLimits.llmStreamStallTimeoutMs,
							editStreamStarted,
						);
						stallTimer = setTimeout(() => {
							resolveMessageOnce({
								type: 'llmError',
								error: {
									message: editStreamStarted
										? 'Edit generation stalled — no tokens received for an extended period. Retrying…'
										: 'Model stream stalled — no tokens received for 60 seconds.',
									fullError: null,
								},
							});
							if (llmCancelToken) {
								this.llmAdapter.abort(llmCancelToken);
							}
						}, stallTimeoutMs);
					};

					this._setIdleStatus(
						'Waiting for model response',
						contextWasTrimmed ? 'Sending trimmed context' : `${chatMode} mode · request in flight`,
					);

					let llmCancelToken: string | null = null;
					let lastEditStreamSignature = '';

					llmCancelToken = this.llmAdapter.sendLLMMessage({
						messagesType: 'chatMessages',
						chatMode,
						messages,
						modelSelection,
						modelSelectionOptions,
						overridesOfModel,
						logging: {
							loggingName: `Chat - ${chatMode}`,
							loggingExtras: { threadId: this.id, nMessagesSent, chatMode },
						},
						separateSystemMessage,
						volatileSystemMessage,
						threadId: this.id,
						onText: ({ fullText, fullReasoning, toolCall }) => {
							resetStallTimer();
							if (shouldTraceEditToolCall(toolCall)) {
								const signature = `${toolCall!.name}|${toolCall!.isDone}|${toolCall!.doneParams.join(',')}|${Object.keys(toolCall!.rawParams).join(',')}`;
								if (signature !== lastEditStreamSignature) {
									const stage = editStreamStarted ? 'stream_progress' : 'stream_start';
									editStreamStarted = true;
									lastEditStreamSignature = signature;
									logEditDiagnostic(stage, { turn: nMessagesSent, ...summarizeEditToolCall(toolCall) });
								}
							}
							this.llmStreamInfo = {
								displayContentSoFar: fullText,
								reasoningSoFar: fullReasoning,
								toolCallSoFar: toolCall ?? null,
							};
							if (llmCancelToken) {
								this._setStreamStateLlm(llmCancelToken);
							}
						},
						onFinalMessage: async ({ fullText, fullReasoning, toolCall, anthropicReasoning, usage }) => {
							if (toolCall && isEditToolName(toolCall.name)) {
								logEditDiagnostic('llm_final', {
									turn: nMessagesSent,
									textLen: fullText.length,
									outputTokens: usage?.outputTokens,
									...summarizeEditToolCall(toolCall),
								});
							} else if (lastEditStreamSignature) {
								warnEditDiagnostic('llm_final', {
									turn: nMessagesSent,
									textLen: fullText.length,
									outputTokens: usage?.outputTokens,
									hadStreamedEdit: true,
									hasToolCall: false,
									lastStreamSignature: lastEditStreamSignature,
								});
							}
							addUsageToRunTotals(runTokenTotals, usage);
							lastLlmOutputTokens = usage?.outputTokens;
							if (usage && modelSelection) {
								this.usageMetering.recordTurn({
									usage,
									providerName: modelSelection.providerName,
									modelName: modelSelection.modelName,
									threadId: this.id,
								});
							}
							resolveMessageOnce({
								type: 'llmDone',
								toolCall,
								info: { fullText, fullReasoning, anthropicReasoning },
							});
						},
						onError: async (error) => {
							if (editStreamStarted) {
								errorEditDiagnostic('llm_final', {
									turn: nMessagesSent,
									phase: 'error',
									error: error.message,
									hadStreamedEdit: true,
								});
							}
							resolveMessageOnce({ type: 'llmError', error });
						},
						onAbort: () => {
							if (editStreamStarted) {
								warnEditDiagnostic('llm_final', {
									turn: nMessagesSent,
									phase: 'aborted',
									hadStreamedEdit: true,
								});
							}
							resolveMessageOnce({ type: 'llmAborted' });
						},
					});

					if (!llmCancelToken) {
						this._showError('There was an unexpected error when sending your chat message.');
						break;
					}

					this.llmStreamInfo = {
						displayContentSoFar: '',
						reasoningSoFar: '',
						toolCallSoFar: null,
					};
					this._setStreamStateLlm(llmCancelToken);
					resetStallTimer();
					const llmRes = await messageIsDonePromise;

					if (this.streamPhase !== 'llm' && this.streamPhase !== 'idle') {
						return;
					}

					if (llmRes.type === 'llmAborted') {
						this._finishRun(null);
						return;
					}

					if (llmRes.type === 'llmError') {
						const { error } = llmRes;
						if (editStreamStarted && error && isStreamStallLLMError(error)) {
							const toolCallSoFar = this.llmStreamInfo?.toolCallSoFar;
							if (toolCallSoFar && isEditToolName(toolCallSoFar.name)) {
								markInterruptedEditTool(editCompletionTracker);
							}
						}
						if (error && isRateLimitLLMError(error) && modelSelection) {
							recordProviderRateLimitHit(modelSelection.providerName, error, modelSelection.modelName);
						}
						const maxRetries = error ? getMaxLLMRetryAttempts(error) : CHAT_RETRIES;
						if (nAttempts < maxRetries) {
							shouldRetryLLM = true;
							if (error && shouldForceAggressiveTrimOnRetry(error)) {
								await prepareMessagesForTurn(true);
							}
							const retryDelayMs = error ? getLLMRetryDelayMs(error, nAttempts, RETRY_DELAY) : RETRY_DELAY;
							const retryReason =
								error && isRateLimitLLMError(error)
									? `Rate limit — waiting ${Math.ceil(retryDelayMs / 1000)}s (context trimmed)`
									: `Attempt ${nAttempts + 1} of ${maxRetries} after a transient error`;
							this._setIdleStatus('Retrying model request', retryReason);
							await timeout(retryDelayMs);
							if (this.interruptedWhenIdle || this.isCancelled) {
								this._finishRun(null);
								return;
							}
							continue;
						}

						if (
							editStreamStarted &&
							error &&
							isStreamStallLLMError(error) &&
							editCompletionTracker.nudgeCount < MAX_EDIT_COMPLETION_NUDGES
						) {
							const toolCallSoFar = this.llmStreamInfo?.toolCallSoFar;
							if (toolCallSoFar && isEditToolName(toolCallSoFar.name)) {
								this._appendMessage({
									role: 'interrupted_streaming_tool',
									name: toolCallSoFar.name,
									mcpServerName: undefined,
								});
							}
							editCompletionTracker.nudgeCount += 1;
							editCompletionTracker.interruptedEditTool = true;
							editCompletionHint = buildEditCompletionHint({ interruptedEditTool: true });
							shouldSendAnotherMessage = true;
							warnEditDiagnostic('completion_nudge', { turn: nMessagesSent, reason: 'stream_stall_exhausted' });
							break;
						}

						const { displayContentSoFar, reasoningSoFar, toolCallSoFar } = this.llmStreamInfo ?? {
							displayContentSoFar: '',
							reasoningSoFar: '',
							toolCallSoFar: null,
						};
						this._appendMessage({
							role: 'assistant',
							displayContent: displayContentSoFar,
							reasoning: reasoningSoFar,
							anthropicReasoning: null,
						});
						if (toolCallSoFar) {
							this._appendMessage({
								role: 'interrupted_streaming_tool',
								name: toolCallSoFar.name,
								mcpServerName: undefined,
							});
						}

						const userMessage =
							error && isRateLimitLLMError(error)
								? `${error.message}\n\n${formatRateLimitCooldownMessage(
										getProviderRateLimitCooldownMs(
											modelSelection?.providerName ?? '',
											modelSelection?.modelName,
										),
									)}`
								: error?.message;
						this._showError(userMessage ?? 'Model request failed.');
						this._finishRun(null);
						return;
					}

					const { toolCall, info } = llmRes;
					if (modelSelection) {
						clearProviderRateLimitCooldown(modelSelection.providerName, modelSelection.modelName);
					}

					this._appendMessage({
						role: 'assistant',
						displayContent: info.fullText,
						reasoning: info.fullReasoning,
						anthropicReasoning: info.anthropicReasoning,
					});

					this._setIdleStatus(
						'Processing model response',
						toolCall ? 'Preparing tool call' : 'Finishing turn',
					);

					if (!toolCall) {
						const toolCallSoFar = this.llmStreamInfo?.toolCallSoFar;
						if (toolCallSoFar && isEditToolName(toolCallSoFar.name)) {
							warnEditDiagnostic('stream_interrupted', {
								turn: nMessagesSent,
								...summarizeEditToolCall(toolCallSoFar),
							});
							this._appendMessage({
								role: 'interrupted_streaming_tool',
								name: toolCallSoFar.name,
								mcpServerName: undefined,
							});
							markInterruptedEditTool(editCompletionTracker);
						}
					}

					if (toolCall) {
						let toolResult: ToolCallLoopResult;
						if (
							isReadOnlyBatchTool(toolCall.name) &&
							shouldUseParallelReadBatching(this.settings.globalSettings)
						) {
							toolResult = await this._runReadOnlyToolBatch({
								primaryToolCall: toolCall,
								chatMode,
								modelSelection,
								modelSelectionOptions,
								overridesOfModel,
								chatMessages,
								readOnlyCallCounts,
							});
						} else {
							toolResult = await this._runToolCall(toolCall.name, toolCall.id, undefined, {
								preapproved: false,
								unvalidatedToolParams: toolCall.rawParams,
								fileEditCounts,
								readOnlyCallCounts,
								sandboxVerificationTracker,
								editCompletionTracker,
							});
						}

						if (toolResult.interrupted) {
							this._finishRun(null);
							return;
						}
						if (toolResult.awaitingUserApproval) {
							isRunningWhenEnd = 'awaiting_user';
						} else if (toolResult.status === 'error' || toolResult.status === 'invalid_params') {
							if (toolResult.status === 'invalid_params' && isEditToolName(toolCall.name)) {
								const lastToolMsg = this.thread.messages.filter((m) => m.role === 'tool').at(-1);
								const validateError =
									lastToolMsg?.role === 'tool' && lastToolMsg.type === 'invalid_params'
										? lastToolMsg.content
										: '';
								if (
									isMissingEditContentError(toolCall.name, validateError) ||
									isLikelyOutputTruncated(lastLlmOutputTokens, AGENT_ANTHROPIC_OUTPUT_TOKENS) ||
									isLikelyOutputTruncated(lastLlmOutputTokens, 8192)
								) {
									markTruncatedEditTool(editCompletionTracker);
									editCompletionHint = buildEditCompletionHint({
										interruptedEditTool: false,
										truncatedEditTool: true,
									});
									warnEditDiagnostic('completion_nudge', {
										turn: nMessagesSent,
										reason: 'truncated_edit_params',
										outputTokens: lastLlmOutputTokens,
									});
								}
							}
							consecutiveToolFails += 1;
							if (consecutiveToolFails >= agentLoopLimits.maxConsecutiveToolFails) {
								this._appendMessage({
									role: 'assistant',
									displayContent: `Stopped after ${agentLoopLimits.maxConsecutiveToolFails} consecutive tool failures. Review the errors above and try again.`,
									reasoning: '',
									anthropicReasoning: null,
								});
								break;
							}
							shouldSendAnotherMessage = true;
						} else {
							consecutiveToolFails = 0;
							shouldSendAnotherMessage = true;
						}

						this._setIdleStatus('Continuing agent', 'Tools finished · preparing next model call');
					} else {
						const lastUserMessage = [...chatMessages].reverse().find((m) => m.role === 'user');
						const userMessageText = lastUserMessage?.role === 'user' ? lastUserMessage.content : '';
						const inRateLimitCooldown =
							modelSelection &&
							getProviderRateLimitCooldownMs(modelSelection.providerName, modelSelection.modelName) > 0;

						if (
							!inRateLimitCooldown &&
							needsEditCompletion({
								tracker: editCompletionTracker,
								fileEditCounts,
								readOnlyCallCount: readOnlyCallCounts.total,
								userMessage: userMessageText,
								chatMode,
							})
						) {
							const interrupted = editCompletionTracker.interruptedEditTool;
							const truncated = editCompletionTracker.truncatedEditTool;
							editCompletionTracker.nudgeCount += 1;
							editCompletionTracker.interruptedEditTool = false;
							editCompletionTracker.truncatedEditTool = false;
							editCompletionHint = buildEditCompletionHint({
								interruptedEditTool: interrupted,
								truncatedEditTool: truncated,
							});
							shouldSendAnotherMessage = true;
							logEditDiagnostic('completion_nudge', {
								turn: nMessagesSent,
								nudgeCount: editCompletionTracker.nudgeCount,
								interruptedEditTool: interrupted,
								readOnlyCalls: readOnlyCallCounts.total,
							});
							this._setIdleStatus(
								'Edit required',
								interrupted
									? 'Previous edit was interrupted — retrying'
									: 'Exploration done — file edit still required',
							);
						} else if (
							chatMode === 'agent' &&
							needsSandboxVerification(sandboxVerificationTracker, fileEditCounts, repoProfile) &&
							sandboxVerificationTracker.nudgeCount < MAX_SANDBOX_VERIFICATION_NUDGES &&
							!inRateLimitCooldown
						) {
							sandboxVerificationTracker.nudgeCount += 1;
							sandboxVerificationHint = buildSandboxVerificationHint(repoProfile);
							shouldSendAnotherMessage = true;
							this._setIdleStatus(
								'Sandbox verification required',
								'Code changes need build/test/preview in terminal sandbox',
							);
						}
					}
				}
			}

			if (!isRunningWhenEnd) {
				this._completeRemainingPlanItems();
				this._finalizeDeliveryAtEndOfRun();
			}

			this._finishRun(isRunningWhenEnd ?? null);
		} finally {
			if (runTokenTotals.turns > 0) {
				console.info(formatAgentRunTokenSummary(runTokenTotals));
			}
		}
	}
}
