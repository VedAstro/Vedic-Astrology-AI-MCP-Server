import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// Per-tool deferred-loading metadata. Mirrors Claude Code's defer_loading + searchHint
// + alwaysLoad pattern, but applied client-side (qwen/DashScope has no native
// tool_reference content block). The website chat client fetches this resource on
// MCP connect, then on each turn ships only:
//   • alwaysLoad tools          (visible turn 1)
//   • previously-discovered tools (added to a per-conversation set after search_tools
//     surfaces them)
//   • the synthetic search_tools tool itself (registered client-side)
//
// searchHint convention: 3-10 words, no trailing period, prefer terms NOT already in
// the tool name.

export type ToolMetaEntry = {
  alwaysLoad: boolean;
  defer_loading: boolean;
  searchHint: string;
};

export const TOOL_METADATA: Record<string, ToolMetaEntry> = {
  // ── Deferred (loaded on demand via search_tools) ──
  predict_birth_time_range_ncc: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "unknown birth hour body features",
  },
  get_horoscope_predictions: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "personality life chart vedic reading",
  },
  get_match_report: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "couple compatibility kuta marriage two-people",
  },
  get_numerology_prediction: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "name number chaldean meaning",
  },
  numerology_prediction: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "name number chaldean meaning",
  },
  get_current_transits: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "gochara planet positions ashtakvarga sky",
  },
  get_dasa_for_life: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "whole life timeline periods dasa systems",
  },
  get_dasa_at_time: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "past future period specific date",
  },
  get_horary_prediction: {
    alwaysLoad: false,
    defer_loading: true,
    searchHint: "prasna horary result percentage marks score exam prediction chance",
  },
};

export const TOOL_METADATA_VERSION = 4;
export const TOOL_METADATA_URI = "vedastro://tool-metadata/list";

export function registerToolMetadataResource(server: McpServer): void {
  server.registerResource(
    "tool_metadata",
    TOOL_METADATA_URI,
    {
      title: "VedAstro Tool Metadata",
      description:
        "Per-tool metadata (alwaysLoad, defer_loading, searchHint) for client-side deferred tool loading. " +
        "Clients should ship only alwaysLoad tools and previously-discovered tools per turn, " +
        "plus a synthetic search_tools tool to surface deferred ones on demand.",
      mimeType: "application/json",
    },
    async () => ({
      contents: [
        {
          uri: TOOL_METADATA_URI,
          mimeType: "application/json",
          text: JSON.stringify(
            { version: TOOL_METADATA_VERSION, tools: TOOL_METADATA },
            null,
            2,
          ),
        },
      ],
    }),
  );
}
