import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../dist/src/server.js";

const toolNames = [
  "get_current_transits", "get_dasa_at_time", "get_dasa_for_life", "get_horary_prediction",
  "get_horoscope_predictions", "get_match_report", "get_numerology_prediction",
  "numerology_prediction", "predict_birth_time_range_ncc",
];

test("the built stdio adapter exposes the full tool catalog", async () => {
  const client = new Client({ name: "vedastro-tests", version: "1.0" });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: ["dist/src/stdio.js"],
      stderr: "inherit",
    }));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), toolNames);
  } finally {
    await client.close();
  }
});

test("only the supplied key is forwarded, and absent keys use the REST free tier", async () => {
  for (const key of [undefined, "test-subscriber-credential"]) {
    const apiFetch = async (url, init) => {
      assert.equal(url, "https://vedastro.zaishi.net/api/Calculate/NameNumberPrediction/FullName/Example%20Studio");
      assert.equal(new Headers(init.headers).get("x-api-key"), key ?? null);
      return Response.json({ Status: "Pass", Payload: { Number: 4 } });
    };
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createServer(key, apiFetch);
    const client = new Client({ name: "vedastro-tests", version: "1.0" });
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const result = await client.callTool({ name: "get_numerology_prediction", arguments: { name: "Example Studio" } });
      assert.equal(result.isError, undefined);
      assert.deepEqual(JSON.parse(result.content[0].text), { Number: 4 });
    } finally {
      await client.close();
      await server.close();
    }
  }
});
