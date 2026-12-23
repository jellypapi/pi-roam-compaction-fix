// The plugin on a session's worker: one always-installed extension whose hook writes each compaction's summary
// (`summary.ts`). Without a summary from it, Durable's own compaction goes on as if the plugin were not there.

import { BACKGROUND_CONTEXT, contribute, defineFacet, reportError } from "@earendil-works/pi-roam/v1";
import {
	type AssistantMessage,
	CompactionTask,
	type ConversationId,
	defineExtension,
	hook,
	recordUsage,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { compactionPlugin } from "./plugin.ts";
import { summarize } from "./summary.ts";

export default defineFacet((host) => {
	contribute(host, compactionPlugin.id("worker"), (part) => {
		const harness = part.registry(SessionHarness);
		/** Adds a summary request's spend to its conversation's usage, as Durable records its own. */
		const spent = async (conversation: ConversationId, { provider, model, usage }: AssistantMessage) => {
			if (harness.value === undefined || harness.value.closing) return;
			try {
				await harness.value.durable.commit(
					(tx) => recordUsage(tx, conversation, "models", `${provider}/${model}`, usage),
					BACKGROUND_CONTEXT,
				);
			} catch (error) {
				reportError("ruah.compaction: recording a summary's spend", error, BACKGROUND_CONTEXT);
			}
		};
		part.contribute(HarnessPlugins, [
			defineExtension({
				name: compactionPlugin.id("summary"),
				hooks: [
					hook(CompactionTask, {
						beforeCompact: async (compaction, api, context) => {
							const summary = await summarize(compaction, api, spent, context);
							return summary === undefined ? undefined : { kind: "summary", summary };
						},
					}),
				],
			}),
		]);
	});
});
