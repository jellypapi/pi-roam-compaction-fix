// What a compaction asks its model: the words and the transcript of Durable's own compaction (`compaction.ts` in
// @earendil-works/pi-durable 1.10.0), which exports neither. `test/compaction.test.ts` compares the two requests, so a
// Pi Roam that changes its own shows there.

import type { Message } from "@earendil-works/pi-roam/v1/worker";

/** The longest tool result text the transcript keeps. */
const TOOL_RESULT_MAX_CHARS = 2000;

const SYSTEM = `You are a context summarization assistant. Your task is to read a conversation between a user and an AI assistant, then produce a structured summary following the exact format specified.

Do NOT continue the conversation. Do NOT respond to any questions in the conversation. ONLY output the structured summary.`;

const PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work. If the conversation starts with an earlier summary, preserve its information and fold the newer messages into it.

Use this EXACT format:

## Goal
[What is the user trying to accomplish? Can be multiple items if the session covers different tasks.]

## Constraints & Preferences
- [Any constraints, preferences, or requirements mentioned by user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks/changes]

### In Progress
- [ ] [Current work]

### Blocked
- [Issues preventing progress, if any]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Any data, examples, or references needed to continue]
- [Or "(none)" if not applicable]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;

/** The request for a summary of `messages`, with the asker's `instructions`, made at `now`. */
export function summaryRequest(messages: readonly Message[], instructions: string | undefined, now: number): Message[] {
	const focus = instructions === undefined ? "" : `\n\nAdditional focus: ${instructions}`;
	const text = `<conversation>\n${transcript(messages)}\n</conversation>\n\n${PROMPT}${focus}`;
	return [
		{ role: "system", content: SYSTEM, timestamp: now },
		{ role: "user", content: [{ type: "text", text }], timestamp: now },
	];
}

/** `messages` as plain text, so the model reads a transcript instead of continuing it: no system messages, no thinking. */
function transcript(messages: readonly Message[]): string {
	const parts: string[] = [];
	for (const message of messages) {
		if (message.role === "user") {
			const text = textOf(message.content);
			if (text !== "") parts.push(`[User]: ${text}`);
		} else if (message.role === "assistant") {
			const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
			const calls = message.content.flatMap((block) =>
				block.type === "toolCall"
					? [
							`${block.name}(${Object.entries(block.arguments)
								.map(([key, value]) => `${key}=${JSON.stringify(value)}`)
								.join(", ")})`,
						]
					: [],
			);
			if (text.length > 0) parts.push(`[Assistant]: ${text.join("\n")}`);
			if (calls.length > 0) parts.push(`[Assistant tool calls]: ${calls.join("; ")}`);
		} else if (message.role === "toolResult") {
			const text = textOf(message.content);
			if (text !== "") parts.push(`[Tool result]: ${cut(text)}`);
		}
	}
	return parts.join("\n\n");
}

function textOf(content: string | readonly { readonly type: string; readonly text?: string }[]): string {
	if (typeof content === "string") return content;
	return content
		.flatMap((block) => (block.type === "text" && block.text !== undefined ? [block.text] : []))
		.join("\n");
}

function cut(text: string): string {
	if (text.length <= TOOL_RESULT_MAX_CHARS) return text;
	const more = text.length - TOOL_RESULT_MAX_CHARS;
	return `${text.slice(0, TOOL_RESULT_MAX_CHARS)}\n\n[... ${more} more characters truncated]`;
}
