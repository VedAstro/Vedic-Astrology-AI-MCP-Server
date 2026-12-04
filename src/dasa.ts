import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { birthParamsSchema, dateSchema, timeSchema, timezoneSchema } from "./validators.js";
import { resolveBirthTimeContext } from "./location-resolver.js";

export const DASA_SYSTEMS = ["Vimshottari", "VimshottariJanma", "VimshottariLagna", "VimshottariUtpanna", "VimshottariKshema", "VimshottariAdhana", "Ashtottari", "Shodshottari", "Dvadashottari", "Panchottari", "Satabdika", "ChaturashitiSama", "DwisaptatiSama", "Shastihayani", "ShattrimshatSama", "Tara", "TribhagiVimshottari", "TithiAshtottari", "Moola", "Narayana", "Shoola", "Sudarsana", "Chara", "Kalachakra"] as const;
const LEVEL_NAMES = ["Dasa", "Bhukti", "Antaram", "Sukshma", "Prana", "Avi Prana", "Viprana", "Ashtama"];
const API = "https://vedastro.zaishi.net/api";

type Input = {
  location_name?: string;
  latitude: string;
  longitude: string;
  timezone: string;
  birth_date: string;
  birth_time: string;
  system: string;
  levels: number;
  query_text?: string;
  check_date?: string;
  check_time?: string;
  check_timezone?: string;
};
type Level = { Level: number; Type?: string; Lord: { Kind: string; Name: string }; Start: string; End: string; Track?: string | null };
type DasaPayload = { Levels?: Level[]; Periods?: unknown[]; [key: string]: unknown };
export type DasaDependencies = {
  fetch: typeof fetch;
  api: string;
};

export async function calculateDasa(kind: "DasaAtTime" | "DasaForLife", input: Input, apiKey?: string, overrides: Partial<DasaDependencies> = {}) {
  if (input.system === "Moola" && input.levels !== 1) throw new Error("Moola defines major periods only. Request levels: 1.");
  const deps = { fetch, api: API, ...overrides };
  const { location, timezone } = resolveBirthTimeContext(input);
  const time = (date: string, clock: string, offset: string) => ({ StdTime: `${clock} ${date} ${offset}`, Location: { Name: location.name, Longitude: Number(location.longitude), Latitude: Number(location.latitude) } });
  // Product decision: MCP Dasa tools stay on Raman, the site's predictive default. Unlike the
  // public Dasa pages (Lahiri), an assistant's period answers must match the site's tools.
  const body: Record<string, unknown> = { birthTime: time(input.birth_date, input.birth_time, timezone), system: input.system, depth: input.levels, Ayanamsa: "RAMAN", APIKey: apiKey || "FreeAPIUser" };
  if (kind === "DasaAtTime") {
    if (!input.check_date) throw new Error("check_date is required for get_dasa_at_time.");
    const clock = input.check_time ?? "12:00";
    // The offset for the inspection moment is supplied by the caller; it may differ from birth.
    const checkOffset = input.check_timezone ?? timezone;
    body.at = time(input.check_date, clock, checkOffset);
  }
  const response = await deps.fetch(`${deps.api}/Calculate/${kind}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(apiKey ? { "x-api-key": apiKey } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 429) throw new Error("Rate limit exceeded. Wait before retrying the free MCP tool.");
  if (!response.ok) throw new Error(`VedAstro API error (${kind}): HTTP ${response.status}`);
  const result = await response.json() as { Status: string; Payload: Record<string, DasaPayload> | string };
  if (result.Status !== "Pass") throw new Error(`VedAstro API error (${kind}): ${typeof result.Payload === "string" ? result.Payload : JSON.stringify(result.Payload)}`);
  const payload = typeof result.Payload === "object" ? result.Payload[kind] : undefined;
  if (!payload || !Array.isArray(kind === "DasaAtTime" ? payload.Levels : payload.Periods)) throw new Error(`Unexpected ${kind} response shape.`);
  const query = input.query_text?.trim() || "general dasa overview";
  if (kind === "DasaForLife") return { query, raw_dasa: result.Payload, period_count: payload.Periods!.length };
  return { query, raw_dasa: result.Payload, current_levels: payload.Levels!.map(row => ({
    level: row.Type || LEVEL_NAMES[row.Level - 1], planet: row.Lord.Name,
    lord: row.Lord, track: row.Track ?? null,
    start_utc: new Date(row.Start).toISOString(), end_utc: new Date(row.End).toISOString(), description: "",
  })) };
}

export function registerDasaTools(server: McpServer, apiKey?: string, dependencies: Partial<DasaDependencies> = {}) {
  for (const kind of ["DasaAtTime", "DasaForLife"] as const) {
    const isLife = kind === "DasaForLife";
    const schema = {
      ...birthParamsSchema,
      system: z.enum(DASA_SYSTEMS).optional().default("Vimshottari").describe("Exact Dasa system identifier. Supports all 24 choices; default Vimshottari. Moola requires levels 1."),
      query_text: z.string().optional().default("general dasa overview").describe("Optional user question, preserved as context; this tool returns calculated periods, not generated predictions."),
      levels: z.number().int().min(1).max(8).optional().default(isLife ? 1 : 3).describe("1 Dasa, 2 Bhukti, 3 Antaram, 4 Sukshma, 5 Prana, 6 Avi Prana, 7 Viprana, 8 Ashtama. Moola: 1 only. Whole-life deep expansion can be very large; prefer a date query for deep detail."),
      ...(!isLife ? {
        check_date: dateSchema.describe("Inspection date DD/MM/YYYY, interpreted at the inspection location with check_timezone."),
        check_time: timeSchema.optional().default("12:00").describe("Inspection local time HH:MM, default 12:00."),
        check_timezone: timezoneSchema.optional().describe("UTC offset at the inspection location on check_date (e.g. '+05:30'). Defaults to the birth timezone."),
      } : {}),
    };
    server.tool(isLife ? "get_dasa_for_life" : "get_dasa_at_time",
      isLife ? "Calculate the complete system-defined Dasa life timeline. Default levels 1. Returns all periods, parent relationships, lords, tracks, applicability and calendar metadata without truncation. Raman Ayanamsa. This cycle is not a prediction of lifespan." : "Calculate Dasa periods at a specific moment for any supported system. Default Vimshottari, levels 3, check_time 12:00. Returns raw calculation data plus normalized current_levels, including sign lords and tracks. Raman Ayanamsa. Dates must be inside the selected system's span.",
      schema, { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      async args => ({ content: [{ type: "text" as const, text: JSON.stringify(await calculateDasa(kind, args as Input, apiKey, dependencies)) }] }));
  }
}
