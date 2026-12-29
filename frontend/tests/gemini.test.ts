import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createGeminiClient } from "../lib/atlas/gemini";

function withMockFetch(t: TestContext, handler: typeof fetch) {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "unit-test-key";
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
  });
}

test("Gemini REST interaction sends API key and returns model text", async (t) => {
  withMockFetch(t, async (input, init) => {
    assert.equal(String(input), "https://generativelanguage.googleapis.com/v1beta/interactions");
    assert.equal(new Headers(init?.headers).get("x-goog-api-key"), "unit-test-key");
    assert.equal(JSON.parse(String(init?.body)).model, "gemini-helium");
    return Response.json({
      id: "interaction-1",
      steps: [{ type: "model_output", content: [{ type: "text", text: "Evidence-backed answer." }] }],
    });
  });

  const result = await createGeminiClient().interactions.create({ model: "gemini-helium", input: "Question", store: false });
  assert.equal(result.output_text, "Evidence-backed answer.");
});

test("Gemini REST stream yields server-sent events", async (t) => {
  const event = { event_type: "step.delta", delta: { type: "text", text: "Hello" } };
  withMockFetch(t, async () => new Response(`event: step.delta\ndata: ${JSON.stringify(event)}\n\n`, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  }));

  const stream = await createGeminiClient().interactions.create({ model: "gemini-helium", input: "Question", stream: true });
  const events: unknown[] = [];
  for await (const item of stream) events.push(item);
  assert.deepEqual(events, [event]);
});

test("Gemini REST embeddings map text inputs to returned vectors", async (t) => {
  withMockFetch(t, async (input, init) => {
    assert.match(String(input), /models\/gemini-embedding-2:batchEmbedContents$/);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.requests.length, 2);
    return Response.json({ embeddings: [{ values: [0.1, 0.2] }, { values: [0.3, 0.4] }] });
  });

  const result = await createGeminiClient().models.embedContent({ model: "gemini-embedding-2", contents: ["one", "two"] });
  assert.deepEqual(result.embeddings?.map((item) => item.values), [[0.1, 0.2], [0.3, 0.4]]);
});
