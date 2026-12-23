// A compaction's summary, asked with the words Durable's own compaction uses (`prompt.ts`) and two differences:
//
// - It thinks at most at `medium`, whatever the conversation's level.
// - It may be as long as the model can write. Durable caps thinking and summary together at 0.8 × `reserveTokens`
//   (13,107 tokens), which a model thinking at `max` spends before the summary is done: the compaction fails, and with an
//   automatic one the run that waits for it. pi's CLI had the same failure and dropped its cap (earendil-works/pi#9512).

import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import {
	type Api,
	type AssistantMessage,
	type ConversationId,
	clampThinkingLevel,
	DEFAULT_RETRY_POLICY,
	type HookApi,
	type Message,
	type Model,
	type ModelThinkingLevel,
	retryAssistantCall,
} from "@earendil-works/pi-roam/v1/worker";
import { summaryRequest } from "./prompt.ts";

const LIGHTER: ReadonlySet<ModelThinkingLevel> = new Set(["off", "minimal", "low"]);

/** The level a summary by `model` is thought at in a conversation at `level`: its own up to `medium`, else `medium`. */
export function summaryLevel(model: Model<Api>, level: ModelThinkingLevel): ModelThinkingLevel {
	return LIGHTER.has(level) ? level : clampThinkingLevel(model, "medium");
}

/**
 * The summary of `messages` by the conversation's model; `undefined` when there is none (no model, no clean answer, a
 * cancel), which leaves the compaction to Durable. `spent` is told of every answer: each one was charged.
 */
export async function summarize(
	{ messages, instructions }: { readonly messages: readonly Message[]; readonly instructions?: string },
	api: HookApi,
	spent: (conversation: ConversationId, answer: AssistantMessage) => Promise<void>,
	context: Context,
): Promise<string | undefined> {
	const agent = await api.agent(context);
	const model = agent.model === undefined ? undefined : api.models.getModel(agent.model.provider, agent.model.modelId);
	if (model === undefined) return undefined;
	const level = summaryLevel(model, agent.thinkingLevel);
	const signal = context.abortSignal;
	const answer = await retryAssistantCall(
		async () => {
			// No `maxTokens`: the model's own limit, fitted into its context window by pi-ai.
			const message = await api.models.completeSimple(
				model,
				{ messages: summaryRequest(messages, instructions, api.now()) },
				{
					cacheRetention: "none",
					...(signal === undefined ? {} : { signal }),
					...(level === "off" ? {} : { reasoning: level }),
				},
			);
			await spent(api.conversationId, message);
			return message;
		},
		DEFAULT_RETRY_POLICY,
		signal,
	);
	const summary = summaryText(answer);
	if (summary === undefined && answer.stopReason !== "aborted") {
		const why = `${answer.stopReason}: ${answer.errorMessage ?? "no summary in the answer"}`;
		reportError("ruah.compaction: no summary, left to Durable's own compaction", new Error(why), context);
	}
	return summary;
}

/** The text of a clean answer without a tool call; anything else is no summary. */
function summaryText({ stopReason, content }: AssistantMessage): string | undefined {
	if (stopReason !== "stop" || content.some(({ type }) => type === "toolCall")) return undefined;
	const text = content
		.flatMap((block) => (block.type === "text" ? [block.text] : []))
		.join("\n")
		.trim();
	return text === "" ? undefined : text;
}
