import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type FauxResponseFactory,
	type FauxResponseStep,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type Message,
	type SimpleStreamOptions,
	UsageDoc,
} from "@earendil-works/pi-roam/v1/worker";

const SOURCE = fileURLToPath(new URL("../", import.meta.url));
const FILES = ["README.md", "package.json", "plugin.json", "plugin.ts", "prompt.ts", "summary.ts", "worker.ts"];
/** A copy of the plugin's own files: beside `node_modules`, Pi Roam's built-in plugins lie inside it and it is refused. */
let root: string;
/** About 25,000 tokens: more than the recent context a compaction keeps as it is. */
const LONG = "가나다 ".repeat(25_000);

let t: TestServer | undefined;
let h: TestHarness | undefined;
before(async () => {
	root = await mkdtemp(join(tmpdir(), "pi-roam-compaction-fix-"));
	for (const file of FILES) await cp(join(SOURCE, file), join(root, file));
});
after(() => rm(root, { recursive: true, force: true }));
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		h = undefined;
		t = undefined;
	}
});

/** A conversation at `thinking` with enough in it to compact, on a worker with the plugin or without. */
async function conversation(plugins: readonly string[], thinking: string) {
	t = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins, settings: "agent thing" }, context);
	const code =
		"const { model } = await tools.pi__sessions__session__config({}); " +
		"return await tools.pi__sessions__session__configure(" +
		`{ model: { provider: model.provider, model: "faux-thinking", thinking: "${thinking}" } });`;
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("바꿨어요.")]),
		fauxAssistantMessage([fauxText("첫 답")]),
		fauxAssistantMessage([fauxText("둘째 답")]),
	]);
	await h.ask("생각 수준을 바꿔줘", context);
	await h.ask(`첫 질문 ${LONG}`, context);
	await h.ask(`둘째 질문 ${LONG}`, context);
	const { durable } = await h.harness(context);
	return { durable, root: await durable.root(context) };
}

/** Compacts by hand with `steps` as the model's answers; how the compaction ended. */
async function compact(on: Awaited<ReturnType<typeof conversation>>, steps: readonly FauxResponseStep[]) {
	h!.respond(steps);
	const id = await on.root.compact("파일 경로는 남겨줘", context);
	return (await on.durable.waitForTask(id, context)).state.outcome;
}

type Asked = { readonly messages: readonly Message[]; readonly options: SimpleStreamOptions | undefined };

/** A model that thinks 15,000 tokens at `high` and 3,000 at `medium` before a summary of 3,000: cut off at its cap. */
function thinker(asked: Asked[]): FauxResponseFactory {
	return ({ messages }, options) => {
		asked.push({ messages, options });
		const thinks = options?.reasoning === "high" ? 15_000 : options?.reasoning === "medium" ? 3_000 : 0;
		return thinks + 3_000 > (options?.maxTokens ?? Number.POSITIVE_INFINITY)
			? fauxAssistantMessage([fauxText("## Goal\n쓰다 만")], { stopReason: "length" })
			: fauxAssistantMessage([fauxText("## Goal\n끝까지 쓴 요약")]);
	};
}

const texts = ({ messages }: Asked) =>
	messages.map(({ role, content }) => ({
		role,
		text: typeof content === "string" ? content : content.map((block) => ("text" in block ? block.text : block.type)),
	}));

it("without the plugin, long thinking uses up the summary's cap and the compaction fails", async () => {
	const asked: Asked[] = [];
	const outcome = await compact(await conversation([], "high"), [thinker(asked)]);
	assert.equal(outcome.status, "failed");
	assert.match(JSON.stringify(outcome), /Summarization hit the token limit; the summary is incomplete/);
	assert.deepEqual([asked[0]!.options?.reasoning, asked[0]!.options?.maxTokens], ["high", 13_107]);
});

it("summarizes at medium without the cap, and counts what it cost", async () => {
	const on = await conversation([root], "high");
	const before = await on.durable.snapshot(UsageDoc, on.root.id, context);
	const asked: Asked[] = [];
	assert.equal((await compact(on, [thinker(asked)])).status, "completed");
	assert.deepEqual(
		asked.map(({ options }) => [options?.reasoning, options?.maxTokens, options?.cacheRetention]),
		[["medium", undefined, "none"]],
	);
	const [spent] = Object.values((await on.durable.snapshot(UsageDoc, on.root.id, context))!.models).slice(-1);
	const [had] = Object.values(before!.models).slice(-1);
	assert.ok(spent!.input > had!.input, "the summary's request is counted");
	// The next request starts from the summary, and the first question is gone from it.
	const next: Asked[] = [];
	h!.respond([
		({ messages }, options) => {
			next.push({ messages, options });
			return fauxAssistantMessage([fauxText("이어서 답")]);
		},
	]);
	assert.equal((await h!.ask("이어서", context)).status, "done");
	const sent = JSON.stringify(texts(next[0]!));
	assert.match(sent, /끝까지 쓴 요약/);
	assert.doesNotMatch(sent, /첫 질문/);
	assert.equal(next[0]!.options?.reasoning, "high", "the conversation keeps its own level");
});

it("asks in Durable's own words, and leaves the compaction to it when no summary comes", async () => {
	const asked: Asked[] = [];
	const keep = (answer: ReturnType<typeof fauxAssistantMessage>): FauxResponseFactory => {
		return ({ messages }, options) => {
			asked.push({ messages, options });
			return answer;
		};
	};
	const outcome = await compact(await conversation([root], "high"), [
		keep(fauxAssistantMessage([fauxText("쓰다 만")], { stopReason: "length" })),
		keep(fauxAssistantMessage([fauxText("## Goal\n원래 압축의 요약")])),
	]);
	assert.equal(outcome.status, "completed");
	assert.deepEqual(
		asked.map(({ options }) => options?.reasoning),
		["medium", "high"],
	);
	assert.deepEqual(texts(asked[0]!), texts(asked[1]!));
	assert.match(JSON.stringify(texts(asked[0]!)), /첫 질문.*Additional focus: 파일 경로는 남겨줘/);
});

it("asks again after a passing failure", async () => {
	const asked: Asked[] = [];
	const overloaded: FauxResponseFactory = ({ messages }, options) => {
		asked.push({ messages, options });
		return fauxAssistantMessage([], { stopReason: "error", errorMessage: "overloaded_error: Overloaded" });
	};
	assert.equal((await compact(await conversation([root], "high"), [overloaded, thinker(asked)])).status, "completed");
	assert.deepEqual(
		asked.map(({ options }) => options?.reasoning),
		["medium", "medium"],
	);
});

it("stops with a cancel, asking nothing more", async () => {
	const on = await conversation([root], "high");
	const asking = Promise.withResolvers<void>();
	let more = 0;
	h!.respond([
		(_context, options) => {
			asking.resolve();
			return new Promise((resolve) => {
				options!.signal!.addEventListener("abort", () =>
					resolve(fauxAssistantMessage([], { stopReason: "aborted", errorMessage: "cancelled" })),
				);
			});
		},
		() => {
			more += 1;
			return fauxAssistantMessage([fauxText("## Goal\n취소했는데 온 요약")]);
		},
	]);
	const id = await on.root.compact(undefined, context);
	await asking.promise;
	await on.durable.abortTask(id, context);
	assert.equal((await on.durable.waitForTask(id, context)).state.outcome.status, "aborted");
	assert.equal(more, 0);
});

it("keeps a level below medium", async () => {
	const asked: Asked[] = [];
	assert.equal((await compact(await conversation([root], "low"), [thinker(asked)])).status, "completed");
	assert.equal(asked[0]!.options?.reasoning, "low");
});

it("summarizes an automatic compaction the same way, and the conversation goes on", async () => {
	await conversation([root], "high");
	const summaries: Asked[] = [];
	/** Every request from here: a summary's, told by its transcript, or the conversation's own. */
	const answer: FauxResponseFactory = (request, options, state, model) => {
		if (JSON.stringify(request.messages).includes("<conversation>"))
			return thinker(summaries)(request, options, state, model);
		return fauxAssistantMessage([fauxText("계속 답")]);
	};
	h!.respond(Array.from({ length: 24 }, () => answer));
	// The faux model's context is 128,000 tokens: a background compaction starts past 78,848 of them.
	for (let turn = 0; turn < 6 && summaries.length === 0; turn++)
		assert.equal((await h!.ask(`질문 ${turn} ${LONG}`, context)).status, "done");
	assert.ok(summaries.length > 0, "an automatic compaction ran, asked for by nobody");
	assert.deepEqual([summaries[0]!.options?.reasoning, summaries[0]!.options?.maxTokens], ["medium", undefined]);
	assert.equal((await h!.ask("이어서", context)).status, "done");
});
