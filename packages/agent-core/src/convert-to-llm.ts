






import { ChatMessage } from '@trove/shared-types';
import { getIsReasoningEnabledState, getReservedOutputTokenSpace, getModelCapabilities } from '@trove/llm-gateway';
import { reParsedToolXMLString, chat_systemMessage_stable, chat_systemMessage_volatile } from './prompts.js';
import { getEffectiveRepoProfileMode, isLightAgentEnabled } from './light-agent.js';
import { AnthropicLLMChatMessage, AnthropicReasoning, GeminiLLMChatMessage, LLMChatMessage, LLMFIMMessage, OpenAILLMChatMessage, RawToolParamsObj, ChatMode, FeatureName, ModelSelection, ProviderName, ToolName } from '@trove/shared-types';


import { trimChatMessagesForContextWindow, getAgentEffectiveContextWindow } from './context-window-trim.js';
import { compactStaleToolResults } from './tool-result-compaction.js';
import { AGGRESSIVE_WIRE_TRIM_RATIO, CHARS_PER_TOKEN, computeEffectiveOutputReserve, elideOldestToolResultsFirst } from './wire-message-trim.js';
import { appendAgentTailHintsToMessages, ensureAnthropicConversationEndsWithUser } from './anthropic-conversation.js';

export const EMPTY_MESSAGE = '(empty message)'



export type SimpleLLMMessage = {
	role: 'tool';
	content: string;
	id: string;
	name: ToolName;
	rawParams: RawToolParamsObj;
} | {
	role: 'user';
	content: string;
} | {
	role: 'assistant';
	content: string;
	anthropicReasoning: AnthropicReasoning[] | null;
}



// convert messages as if about to send to openai
/*
reference - https://platform.openai.com/docs/guides/function-calling#function-calling-steps
openai MESSAGE (role=assistant):
"tool_calls":[{
	"type": "function",
	"id": "call_12345xyz",
	"function": {
	"name": "get_weather",
	"arguments": "{\"latitude\":48.8566,\"longitude\":2.3522}"
}]

openai RESPONSE (role=user):
{   "role": "tool",
	"tool_call_id": tool_call.id,
	"content": str(result)    }

also see
openai on prompting - https://platform.openai.com/docs/guides/reasoning#advice-on-prompting
openai on developer system message - https://cdn.openai.com/spec/model-spec-2024-05-08.html#follow-the-chain-of-command
*/


const findLastAssistantInOpenAIMessages = (messages: OpenAILLMChatMessage[]): OpenAILLMChatMessage | undefined => {
	for (let j = messages.length - 1; j >= 0; j--) {
		if (messages[j].role === 'assistant') {
			return messages[j];
		}
	}
	return undefined;
};

const findLastAssistantInAnthropicMessages = (messages: AnthropicLLMChatMessage[]): AnthropicLLMChatMessage | undefined => {
	for (let j = messages.length - 1; j >= 0; j--) {
		if (messages[j].role === 'assistant') {
			return messages[j];
		}
	}
	return undefined;
};

const prepareMessages_openai_tools = (messages: SimpleLLMMessage[]): AnthropicOrOpenAILLMMessage[] => {

	const newMessages: OpenAILLMChatMessage[] = [];

	for (let i = 0; i < messages.length; i += 1) {
		const currMsg = messages[i]

		if (currMsg.role !== 'tool') {
			newMessages.push(currMsg)
			continue
		}

		// attach tool call to the most recent assistant (supports batched parallel tool results)
		const prevMsg = findLastAssistantInOpenAIMessages(newMessages)
		if (prevMsg?.role === 'assistant') {
			const toolCall = {
				type: 'function' as const,
				id: currMsg.id,
				function: {
					name: currMsg.name,
					arguments: JSON.stringify(currMsg.rawParams)
				}
			}
			prevMsg.tool_calls = [...(prevMsg.tool_calls ?? []), toolCall]
		} else {
			// orphaned tool after trimming — fold into user context instead of breaking the API
			newMessages.push({
				role: 'user',
				content: `[Tool result: ${currMsg.name}]\n${currMsg.content}`,
			})
			continue
		}

		// add the tool
		newMessages.push({
			role: 'tool',
			tool_call_id: currMsg.id,
			content: currMsg.content,
		})
	}
	return newMessages

}



// convert messages as if about to send to anthropic
/*
https://docs.anthropic.com/en/docs/build-with-claude/tool-use#tool-use-examples
anthropic MESSAGE (role=assistant):
"content": [{
	"type": "text",
	"text": "<thinking>I need to call the get_weather function, and the user wants SF, which is likely San Francisco, CA.</thinking>"
}, {
	"type": "tool_use",
	"id": "toolu_01A09q90qw90lq917835lq9",
	"name": "get_weather",
	"input": { "location": "San Francisco, CA", "unit": "celsius" }
}]
anthropic RESPONSE (role=user):
"content": [{
	"type": "tool_result",
	"tool_use_id": "toolu_01A09q90qw90lq917835lq9",
	"content": "15 degrees"
}]


Converts:
assistant: ...content
tool: (id, name, params)
->
assistant: ...content, call(name, id, params)
user: ...content, result(id, content)
*/

type AnthropicOrOpenAILLMMessage = AnthropicLLMChatMessage | OpenAILLMChatMessage

/** Coerce message text to a plain string (guards against nested/malformed content). */
const toPlainText = (value: unknown): string => {
	if (typeof value === 'string') {
		return value;
	}
	if (value == null) {
		return '';
	}
	if (typeof value === 'object' && 'text' in value) {
		const nested = (value as { text?: unknown }).text;
		if (typeof nested === 'string') {
			return nested;
		}
	}
	return String(value);
};

const ensureAssistantContentIsBlocks = (msg: AnthropicLLMChatMessage & { role: 'assistant' }): void => {
	if (typeof msg.content === 'string') {
		const text = toPlainText(msg.content);
		msg.content = text ? [{ type: 'text', text }] : [];
	}
};

const sanitizeAnthropicContentBlocks = (messages: AnthropicLLMChatMessage[]): AnthropicLLMChatMessage[] => {
	for (const msg of messages) {
		if (typeof msg.content === 'string') {
			msg.content = toPlainText(msg.content) || EMPTY_MESSAGE;
			continue;
		}
		for (const block of msg.content) {
			if (block.type === 'text') {
				block.text = toPlainText(block.text) || EMPTY_MESSAGE;
			} else if (block.type === 'tool_result') {
				block.content = toPlainText(block.content);
			}
		}
	}
	return messages;
};

const prepareMessages_anthropic_tools = (messages: SimpleLLMMessage[], supportsAnthropicReasoning: boolean): AnthropicOrOpenAILLMMessage[] => {
	const newMessages: AnthropicLLMChatMessage[] = [];

	for (let i = 0; i < messages.length; i += 1) {
		const currMsg = messages[i];

		if (currMsg.role === 'assistant') {
			if (currMsg.anthropicReasoning && supportsAnthropicReasoning) {
				const text = toPlainText(currMsg.content);
				newMessages.push({
					role: 'assistant',
					content: text
						? [...currMsg.anthropicReasoning, { type: 'text' as const, text }]
						: [...currMsg.anthropicReasoning],
				});
			} else {
				newMessages.push({
					role: 'assistant',
					content: toPlainText(currMsg.content),
				});
			}
			continue;
		}

		if (currMsg.role === 'user') {
			newMessages.push({
				role: 'user',
				content: toPlainText(currMsg.content),
			});
			continue;
		}

		if (currMsg.role === 'tool') {
			const prevAssistant = findLastAssistantInAnthropicMessages(newMessages);
			const toolResultContent = toPlainText(currMsg.content);
			let attachedToAssistant = false;

			if (prevAssistant?.role === 'assistant') {
				ensureAssistantContentIsBlocks(prevAssistant);
				if (Array.isArray(prevAssistant.content)) {
					prevAssistant.content.push({
						type: 'tool_use',
						id: currMsg.id,
						name: currMsg.name,
						input: currMsg.rawParams as Record<string, unknown>,
					});
				}
				attachedToAssistant = true;
			}

			const toolResultBlock = {
				type: 'tool_result' as const,
				tool_use_id: currMsg.id,
				content: toolResultContent,
			};

			const lastMsg = newMessages[newMessages.length - 1];
			// Merge parallel tool results into one user message (required by Anthropic)
			if (
				attachedToAssistant
				&& lastMsg?.role === 'user'
				&& Array.isArray(lastMsg.content)
				&& lastMsg.content.length > 0
				&& lastMsg.content.every(b => b.type === 'tool_result')
			) {
				lastMsg.content.push(toolResultBlock);
			} else if (attachedToAssistant) {
				newMessages.push({ role: 'user', content: [toolResultBlock] });
			} else {
				// Orphaned tool after history trimming
				newMessages.push({
					role: 'user',
					content: `[Tool result: ${currMsg.name}]\n${toolResultContent}`,
				});
			}
		}
	}

	return sanitizeAnthropicContentBlocks(newMessages);
};


const prepareMessages_XML_tools = (messages: SimpleLLMMessage[], supportsAnthropicReasoning: boolean): AnthropicOrOpenAILLMMessage[] => {

	const llmChatMessages: AnthropicOrOpenAILLMMessage[] = [];
	for (let i = 0; i < messages.length; i += 1) {

		const c = messages[i]
		const next = 0 <= i + 1 && i + 1 <= messages.length - 1 ? messages[i + 1] : null

		if (c.role === 'assistant') {
			// if called a tool (message after it), re-add its XML to the message
			// alternatively, could just hold onto the original output, but this way requires less piping raw strings everywhere
			let content: AnthropicOrOpenAILLMMessage['content'] = c.content
			if (next?.role === 'tool') {
				content = `${content}\n\n${reParsedToolXMLString(next.name, next.rawParams)}`
			}

			// anthropic reasoning
			if (c.anthropicReasoning && supportsAnthropicReasoning) {
				const text = toPlainText(content)
				content = text ? [...c.anthropicReasoning, { type: 'text' as const, text }] : c.anthropicReasoning
			}
			llmChatMessages.push({
				role: 'assistant',
				content
			})
		}
		// add user or tool to the previous user message
		else if (c.role === 'user' || c.role === 'tool') {
			if (c.role === 'tool')
				c.content = `<${c.name}_result>\n${c.content}\n</${c.name}_result>`

			if (llmChatMessages.length === 0 || llmChatMessages[llmChatMessages.length - 1].role !== 'user')
				llmChatMessages.push({
					role: 'user',
					content: c.content
				})
			else
				llmChatMessages[llmChatMessages.length - 1].content += '\n\n' + c.content
		}
	}
	return llmChatMessages
}


// --- CHAT ---

const prepareOpenAIOrAnthropicMessages = ({
	messages: messages_,
	systemMessage,
	aiInstructions,
	supportsSystemMessage,
	specialToolFormat,
	supportsAnthropicReasoning,
	contextWindow,
	reservedOutputTokenSpace,
	forceAggressiveTrim,
}: {
	messages: SimpleLLMMessage[],
	systemMessage: string,
	aiInstructions: string,
	supportsSystemMessage: false | 'system-role' | 'developer-role' | 'separated',
	specialToolFormat: 'openai-style' | 'anthropic-style' | undefined,
	supportsAnthropicReasoning: boolean,
	contextWindow: number,
	reservedOutputTokenSpace: number | null | undefined,
	forceAggressiveTrim?: boolean,
}): { messages: AnthropicOrOpenAILLMMessage[], separateSystemMessage: string | undefined } => {

	const effectiveOutputReserve = computeEffectiveOutputReserve(reservedOutputTokenSpace)
	let messages: (SimpleLLMMessage | { role: 'system', content: string })[] = structuredClone(messages_)

	// ================ system message ================
	// A COMPLETE HACK: last message is system message for context purposes

	const sysMsgParts: string[] = []
	if (aiInstructions) sysMsgParts.push(`GUIDELINES (from the user's global AI instructions setting):\n${aiInstructions}`)
	if (systemMessage) sysMsgParts.push(systemMessage)
	const combinedSystemMessage = sysMsgParts.join('\n\n')

	messages.unshift({ role: 'system', content: combinedSystemMessage })

	// ================ trim ================
	messages = messages.map(m => ({
		...m,
		content: m.role !== 'tool' ? toPlainText(m.content).trim() : toPlainText(m.content),
	}))

	const baseCharBudget = Math.max(
		(contextWindow - effectiveOutputReserve) * CHARS_PER_TOKEN,
		5_000,
	)
	const charBudget = forceAggressiveTrim ? Math.floor(baseCharBudget * AGGRESSIVE_WIRE_TRIM_RATIO) : baseCharBudget
	elideOldestToolResultsFirst(messages, charBudget)

	// ================ system message hack ================
	const newSysMsg = messages.shift()!.content


	// ================ tools and anthropicReasoning ================
	// SYSTEM MESSAGE HACK: we shifted (removed) the system message role, so now SimpleLLMMessage[] is valid

	let llmChatMessages: AnthropicOrOpenAILLMMessage[] = []
	if (!specialToolFormat) { // XML tool behavior
		llmChatMessages = prepareMessages_XML_tools(messages as SimpleLLMMessage[], supportsAnthropicReasoning)
	}
	else if (specialToolFormat === 'anthropic-style') {
		llmChatMessages = prepareMessages_anthropic_tools(messages as SimpleLLMMessage[], supportsAnthropicReasoning)
	}
	else if (specialToolFormat === 'openai-style') {
		llmChatMessages = prepareMessages_openai_tools(messages as SimpleLLMMessage[])
	}
	const llmMessages = llmChatMessages


	// ================ system message add as first llmMessage ================

	let separateSystemMessageStr: string | undefined = undefined

	// if supports system message
	if (supportsSystemMessage) {
		if (supportsSystemMessage === 'separated')
			separateSystemMessageStr = newSysMsg
		else if (supportsSystemMessage === 'system-role')
			llmMessages.unshift({ role: 'system', content: newSysMsg }) // add new first message
		else if (supportsSystemMessage === 'developer-role')
			llmMessages.unshift({ role: 'developer', content: newSysMsg }) // add new first message
	}
	// if does not support system message
	else {
		const newFirstMessage = {
			role: 'user',
			content: `<SYSTEM_MESSAGE>\n${newSysMsg}\n</SYSTEM_MESSAGE>\n${llmMessages[0].content}`
		} as const
		llmMessages.splice(0, 1) // delete first message
		llmMessages.unshift(newFirstMessage) // add new first message
	}


	// ================ no empty message ================
	for (let i = 0; i < llmMessages.length; i += 1) {
		const currMsg: AnthropicOrOpenAILLMMessage = llmMessages[i]
		const nextMsg: AnthropicOrOpenAILLMMessage | undefined = llmMessages[i + 1]

		if (currMsg.role === 'tool') continue

		// if content is a string, replace string with empty msg
		if (typeof currMsg.content === 'string') {
			currMsg.content = currMsg.content || EMPTY_MESSAGE
		}
		else {
			// allowed to be empty if has a tool in it or following it
			if (currMsg.content.find(c => c.type === 'tool_result' || c.type === 'tool_use')) {
				currMsg.content = currMsg.content.filter(c => !(c.type === 'text' && !c.text)) as any
				continue
			}
			if (nextMsg?.role === 'tool') continue

			// replace any empty text entries with empty msg, and make sure there's at least 1 entry
			for (const c of currMsg.content) {
				if (c.type === 'text') c.text = toPlainText(c.text) || EMPTY_MESSAGE
			}
			if (currMsg.content.length === 0) currMsg.content = [{ type: 'text', text: EMPTY_MESSAGE }]
		}
	}

	if (supportsAnthropicReasoning) {
		ensureAnthropicConversationEndsWithUser(llmMessages);
	}

	return {
		messages: llmMessages,
		separateSystemMessage: separateSystemMessageStr,
	} as const
}




type GeminiUserPart = (GeminiLLMChatMessage & { role: 'user' })['parts'][0]
type GeminiModelPart = (GeminiLLMChatMessage & { role: 'model' })['parts'][0]
const prepareGeminiMessages = (messages: AnthropicLLMChatMessage[]) => {
	let latestToolName: ToolName | undefined = undefined
	const messages2: GeminiLLMChatMessage[] = messages.map((m): GeminiLLMChatMessage | null => {
		if (m.role === 'assistant') {
			if (typeof m.content === 'string') {
				return { role: 'model', parts: [{ text: m.content }] }
			}
			else {
				const parts: GeminiModelPart[] = m.content.map((c): GeminiModelPart | null => {
					if (c.type === 'text') {
						return { text: c.text }
					}
					else if (c.type === 'tool_use') {
						latestToolName = c.name
						return { functionCall: { id: c.id, name: c.name, args: c.input } }
					}
					else return null
				}).filter(m => !!m)
				return { role: 'model', parts, }
			}
		}
		else if (m.role === 'user') {
			if (typeof m.content === 'string') {
				return { role: 'user', parts: [{ text: m.content }] } satisfies GeminiLLMChatMessage
			}
			else {
				const parts: GeminiUserPart[] = m.content.map((c): GeminiUserPart | null => {
					if (c.type === 'text') {
						return { text: c.text }
					}
					else if (c.type === 'tool_result') {
						if (!latestToolName) return null
						return { functionResponse: { id: c.tool_use_id, name: latestToolName, response: { output: c.content } } }
					}
					else return null
				}).filter(m => !!m)
				return { role: 'user', parts, }
			}

		}
		else return null
	}).filter(m => !!m)

	return messages2
}


export const prepareMessages = (params: {
	messages: SimpleLLMMessage[],
	systemMessage: string,
	aiInstructions: string,
	supportsSystemMessage: false | 'system-role' | 'developer-role' | 'separated',
	specialToolFormat: 'openai-style' | 'anthropic-style' | 'gemini-style' | undefined,
	supportsAnthropicReasoning: boolean,
	contextWindow: number,
	reservedOutputTokenSpace: number | null | undefined,
	providerName: ProviderName,
	forceAggressiveTrim?: boolean,
}): { messages: LLMChatMessage[], separateSystemMessage: string | undefined } => {

	const specialFormat = params.specialToolFormat // this is just for ts stupidness

	// if need to convert to gemini style of messaes, do that (treat as anthropic style, then convert to gemini style)
	if (params.providerName === 'gemini' || specialFormat === 'gemini-style') {
		const res = prepareOpenAIOrAnthropicMessages({ ...params, specialToolFormat: specialFormat === 'gemini-style' ? 'anthropic-style' : undefined })
		const messages = res.messages as AnthropicLLMChatMessage[]
		const messages2 = prepareGeminiMessages(messages)
		return { messages: messages2, separateSystemMessage: res.separateSystemMessage }
	}

	return prepareOpenAIOrAnthropicMessages({ ...params, specialToolFormat: specialFormat })
}

export type RunContextBlocks = { stableBlock: string; volatileBlock: string };
