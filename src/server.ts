import { registerDasaTools } from "./dasa.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerHoraryTool } from "./horary.js";
import { registerToolMetadataResource } from "./toolMetadata.js";
import {
  birthParamsSchema as sharedBirthParamsSchema,
  dateSchema,
  latitudeSchema,
  locationNameSchema,
  longitudeSchema,
  timeSchema,
  timezoneSchema,
} from "./validators.js";
import { resolveBirthTimeContext } from "./location-resolver.js";

const VEDASTRO_API = "https://vedastro.zaishi.net/api";
const FETCH_TIMEOUT_MS = 30_000; // 30 second timeout for upstream API calls

// ── Shared helpers ──────────────────────────────────────────────────────────

/** Build auth headers for VedAstro API */
function authHeaders(apiKey?: string): Record<string, string> {
  return apiKey ? { "x-api-key": apiKey } : {};
}

/** Build GET URL time/location/ayanamsa path segment */
function timeLocationPath(
  latitude: string,
  longitude: string,
  birth_time: string,
  birth_date: string,
  timezone: string,
): string {
  return (
    `/Location/${latitude},${longitude}` +
    `/Time/${birth_time}/${birth_date}/${timezone}` +
    `/Ayanamsa/RAMAN`
  );
}

/** Build a POST body Time object for VedAstro API */
function buildTimeBody(
  lat: string,
  lon: string,
  time: string,
  date: string,
  tz: string,
) {
  return {
    StdTime: `${time} ${date} ${tz}`,
    Location: {
      Name: "Birth",
      Longitude: parseFloat(lon),
      Latitude: parseFloat(lat),
    },
  };
}

/** Call VedAstro API with timeout and error handling */
async function vedAstroFetch(
  url: string,
  apiKey?: string,
  label?: string,
  apiFetch: typeof fetch = fetch,
): Promise<unknown> {
  const res = await apiFetch(url, {
    headers: authHeaders(apiKey),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (res.status === 429) {
    throw new Error(
      "Rate limit exceeded (5 requests/minute on free tier). " +
        "Wait 60 seconds or upgrade to unlimited at https://vedastro.org/Pricing.html",
    );
  }
  if (!res.ok) {
    throw new Error(
      `VedAstro API error${label ? ` (${label})` : ""}: HTTP ${res.status}`,
    );
  }

  const json = (await res.json()) as { Status: string; Payload: unknown };
  if (json.Status !== "Pass") {
    const detail = typeof json.Payload === "string" ? json.Payload : JSON.stringify(json.Payload);
    throw new Error(
      `VedAstro API error${label ? ` (${label})` : ""}: ${detail}`,
    );
  }

  return json.Payload;
}

import type { ResolvedLocation } from "./location-resolver.js";

type NccPredictionResult = {
  birth_time_range: string;
  probability: number;
  rising_sign: string;
  source_rank: 1;
};

const NCC_BODY_HEIGHT_OPTIONS = ["Short", "Medium", "Tall"] as const;
const NCC_BODY_SHAPE_OPTIONS = ["Slim", "Medium", "Curvy", "Athletic"] as const;
const NCC_HAIR_OPTIONS = ["Curly", "Thin", "Medium", "Thick"] as const;
const NCC_LIPS_OPTIONS = ["Thin", "Medium", "Thick"] as const;
const NCC_NOSE_OPTIONS = ["Snub", "Medium", "Straight", "Big"] as const;
const NCC_COMPLEXION_OPTIONS = ["Brown", "Dark", "Fair", "Ruddy", "Swarthy"] as const;
const NCC_FACE_SHAPE_OPTIONS = ["Long", "Oval", "Round", "Square"] as const;
const NCC_CONSTITUTION_OPTIONS = ["Bilious", "Phlegmatic", "Windy"] as const;
const NCC_PERSONALITY_OPTIONS = ["Active", "Gentle", "Jovial", "Reserved", "Versatile"] as const;
const NCC_TOP_K = 3;

// New type definitions without LLM
type HoroscopePredictionResult = {
  query: string;
  predictions: unknown[];
  prediction_count: number;
};

type MatchReportResult = {
  query: string;
  kuta_score: number;
  male: { Name: string; Gender: string };
  female: { Name: string; Gender: string };
  summary: string;
  prediction_list: unknown[];
};

// New helper functions without LLM
function buildHoroscopePredictionResult(
  queryText: string,
  rawPayload: unknown
): HoroscopePredictionResult {
  const predictions = Array.isArray(rawPayload) ? rawPayload : [];
  return {
    query: queryText,
    predictions,
    prediction_count: predictions.length,
  };
}

function buildMatchReportResult(
  queryText: string,
  rawPayload: unknown
): MatchReportResult {
  const envelope = rawPayload as Record<string, unknown> | null | undefined;
  const report = envelope && Object.hasOwn(envelope, "MatchReport")
    ? envelope.MatchReport
    : rawPayload;
  const p = report as Record<string, unknown> | null | undefined;
  if (!p || typeof p.KutaScore !== "number" || !Number.isFinite(p.KutaScore) ||
      !Array.isArray(p.PredictionList) || p.PredictionList.length === 0) {
    throw new Error("VedAstro could not return a complete compatibility report. No score is available for this request.");
  }
  const male = (p.Male as Record<string, unknown>) || {};
  const female = (p.Female as Record<string, unknown>) || {};
  const summary = p.Summary as { ScoreSummary?: unknown } | null | undefined;

  return {
    query: queryText,
    kuta_score: p.KutaScore,
    male: { Name: String(male.Name || ''), Gender: String(male.Gender || '') },
    female: { Name: String(female.Name || ''), Gender: String(female.Gender || '') },
    summary: typeof summary === "string" ? summary : String(summary?.ScoreSummary ?? ""),
    prediction_list: p.PredictionList,
  };
}

function buildNccPossibleBirthTime(
  location: ResolvedLocation,
  birthDate: string,
  timezone: string,
) {
  return {
    StdTime: `00:00 ${birthDate} ${timezone}`,
    Location: {
      Name: location.name,
      Longitude: parseFloat(location.longitude),
      Latitude: parseFloat(location.latitude),
    },
  };
}

export async function fetchNccTopK(input: {
  birthDate: string;
  location: ResolvedLocation;
  timezone: string;
  bodyHeight: (typeof NCC_BODY_HEIGHT_OPTIONS)[number];
  bodyShape: (typeof NCC_BODY_SHAPE_OPTIONS)[number];
  hair: (typeof NCC_HAIR_OPTIONS)[number];
  lips: (typeof NCC_LIPS_OPTIONS)[number];
  nose: (typeof NCC_NOSE_OPTIONS)[number];
  complexion: (typeof NCC_COMPLEXION_OPTIONS)[number];
  faceShape: (typeof NCC_FACE_SHAPE_OPTIONS)[number];
  constitution: (typeof NCC_CONSTITUTION_OPTIONS)[number];
  personality: (typeof NCC_PERSONALITY_OPTIONS)[number];
  precisionHours?: number;
  modelType?: "NCC" | "KNN";
  apiKey?: string;
}, apiFetch: typeof fetch = fetch): Promise<unknown> {
  const res = await apiFetch(`${VEDASTRO_API}/Calculate/FindBirthTimeByMachineLearningTopK`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(input.apiKey),
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    body: JSON.stringify({
      possibleBirthTime: buildNccPossibleBirthTime(
        input.location,
        input.birthDate,
        input.timezone,
      ),
      bodyHeight: input.bodyHeight,
      bodyShape: input.bodyShape,
      hair: input.hair,
      lips: input.lips,
      nose: input.nose,
      complexion: input.complexion,
      faceShape: input.faceShape,
      constitution: input.constitution,
      personality: input.personality,
      precisionHours: input.precisionHours ?? 2.5 / 60, // 2.5 min — finest NCC resolution (576 slices/day)
      topK: NCC_TOP_K,
      modelType: input.modelType ?? "NCC",
      Ayanamsa: "RAMAN",
    }),
  });

  if (res.status === 429) {
    throw new Error(
      "Rate limit exceeded (5 requests/minute on free tier). " +
        "Wait 60 seconds or upgrade to unlimited at https://vedastro.org/Pricing.html",
    );
  }
  if (!res.ok) {
    throw new Error("VedAstro API error (ncc-birth-time): HTTP " + res.status);
  }

  const json = (await res.json()) as { Status: string; Payload: unknown };
  if (json.Status !== "Pass") {
    const detail = typeof json.Payload === "string" ? json.Payload : JSON.stringify(json.Payload);
    throw new Error(`VedAstro API error (ncc-birth-time): ${detail}`);
  }

  return json.Payload;
}

function extractNccRangeText(range: unknown): string {
  if (!range || typeof range !== "object" || Array.isArray(range)) {
    return "";
  }

  const startStdTime = (
    (range as { Start?: { StdTime?: unknown } }).Start?.StdTime
  );
  const endStdTime = (
    (range as { End?: { StdTime?: unknown } }).End?.StdTime
  );

  const start = typeof startStdTime === "string" ? startStdTime.split(" ")[0]?.trim() ?? "" : "";
  const end = typeof endStdTime === "string" ? endStdTime.split(" ")[0]?.trim() ?? "" : "";

  return start && end ? `${start} - ${end}` : "";
}

export function normalizeNccTopCandidate(payload: unknown): NccPredictionResult {
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new Error("VedAstro API error (ncc-birth-time): invalid payload.");
  }

  const sorted = [...payload].sort((left, right) => {
    const leftProbability = typeof (left as { Probability?: unknown })?.Probability === "number"
      ? ((left as { Probability: number }).Probability)
      : Number.NEGATIVE_INFINITY;
    const rightProbability = typeof (right as { Probability?: unknown })?.Probability === "number"
      ? ((right as { Probability: number }).Probability)
      : Number.NEGATIVE_INFINITY;
    return rightProbability - leftProbability;
  });

  const best = sorted[0];
  if (!best || typeof best !== "object" || Array.isArray(best)) {
    throw new Error("VedAstro API error (ncc-birth-time): invalid payload.");
  }

  const probability = (best as Record<string, unknown>).Probability;
  const risingSign = (best as Record<string, unknown>).RisingSign;
  const birthTimeRange = extractNccRangeText((best as Record<string, unknown>).Range);

  if (typeof probability !== "number" || !Number.isFinite(probability)) {
    throw new Error("VedAstro API error (ncc-birth-time): missing candidate probability.");
  }
  if (typeof risingSign !== "string" || !risingSign.trim()) {
    throw new Error("VedAstro API error (ncc-birth-time): missing candidate rising sign.");
  }
  if (!birthTimeRange) {
    throw new Error("VedAstro API error (ncc-birth-time): missing candidate time range.");
  }

  return {
    birth_time_range: birthTimeRange,
    probability,
    rising_sign: risingSign.trim(),
    source_rank: 1,
  };
}

// ── Birth params schema (reused by 5 tools) ────────────────────────────────
// Sourced from ./validators so every tool exposes the same regex-validated
// contract for birth date / time / timezone / coordinates.

const birthParamsSchema = sharedBirthParamsSchema;

// ── Server factory ──────────────────────────────────────────────────────────

/**
 * Create and configure a new MCP server instance with tools.
 * @param apiKey - Optional VedAstro API key for unlimited requests
 */
export function createServer(apiKey?: string, apiFetch: typeof fetch = fetch): McpServer {
  const server = new McpServer(
    { name: "VedAstro", version: "1.0.0" },
    {
      instructions:
        "Vedic Astrology MCP Server powered by VedAstro.org. " +
        "Provides tools for Vedic (Indian) astrology calculations.\n\n" +
        "IMPORTANT USAGE NOTES:\n" +
        "- All birth dates MUST be in DD/MM/YYYY format (day first, NOT month first). Schema-level regex rejects malformed dates.\n" +
        "- All birth/check times MUST be in HH:MM 24-hour format (00:00 to 23:59). '25:00' or '1:5' will be rejected.\n" +
        "- Birth-chart tools need decimal-degree latitude and longitude plus a ±HH:MM UTC offset for the birth moment. The server does NOT geocode or infer timezones: resolve the place yourself (for example with your own geocoding tool) and pass the numbers, or ask the user for their coordinates and UTC offset.\n" +
        "- The MCP server validates input formats at the schema layer — malformed input fails fast with a clear reason; fix the input rather than retrying with the same format.\n\n" +
        "TOOL SELECTION GUIDE:\n" +
        "- Life predictions and personality analysis -> get_horoscope_predictions\n" +
        "- Horary / Prasna catch-all question answering -> get_horary_prediction. " +
        "Use it for any open-ended, unknown, predictive, hidden-information, result, score, marks, percentage, quantity, chance, probability, rank, timing, decision, yes/no, exam result, lost-object, or event-outcome question when ordinary birth-chart/dasa tools are unsuitable or insufficient.\n" +
        "- Relationship compatibility between two specific people (kuta matching) -> get_match_report\n" +
        "- Name/number analysis -> get_numerology_prediction\n" +
        "- Current planetary transits with Ashtakvarga scores for a person -> get_current_transits\n" +
        "- Complete Dasa life timeline -> get_dasa_for_life (choose system; default levels 1)\n" +
        "- Dasa at any moment (current, past, or future) -> get_dasa_at_time " +
        "(for 'what dasa am I in now?' express the current moment as local check_date/check_time and pass its check_timezone)\n" +
        "- Unknown birth time using date, coordinates, UTC offset, and nine traits -> predict_birth_time_range_ncc\n" +
        "- Horary / Prasna question answering with question_text + a 3-digit Ashtamangala number -> get_horary_prediction\n\n" +
        "IMPORTANT: For relationship compatibility queries, confirm which person is male and which person is female before calling get_match_report. " +
        "Never guess from names or input order, never randomly map first/second person to male/female, and only call get_match_report once the mapping is certain. " +
        "Map the people directly into the male_* and female_* fields — there are no separate gender-hint fields.\n\n" +
        "IMPORTANT: get_horary_prediction REQUIRES a 3-digit number (100-999) that the USER themselves picks while focusing on their question. " +
        "Never invent, randomize, or generate the horary_number yourself — a fabricated number invalidates the reading. " +
        "If the user has not provided a number, ask: 'Please focus on your question and pick any 3-digit number between 100 and 999.'\n\n" +
        "IMPORTANT: If a relevant astrology tool exists for the question, do not refuse with a generic disclaimer and do not say you lack access to specific data. " +
        "Collect missing required fields, then call the tool. For result/marks/percentage/score/rank/chance questions, get_horary_prediction is the catch-all tool. " +
        "When calling get_horary_prediction, pass the user's exact question into question_text so the returned predictions are focused on their query.\n\n" +
        "IMPORTANT: Before calling predict_birth_time_range_ncc, collect ALL NINE body features from the user using the tool's fixed option lists: " +
        "body_height (Short/Medium/Tall), body_shape (Slim/Medium/Curvy/Athletic), hair (Curly/Thin/Medium/Thick), " +
        "lips (Thin/Medium/Thick), nose (Snub/Medium/Straight/Big), complexion (Brown/Dark/Fair/Ruddy/Swarthy), " +
        "face_shape (Long/Oval/Round/Square), constitution (Bilious/Phlegmatic/Windy), personality (Active/Gentle/Jovial/Reserved/Versatile). " +
        "Do NOT call the tool until all nine are confirmed.\n\n" +
        "DEFERRED TOOL LOADING: Some clients only show a small core of tools each turn plus a synthetic " +
        "search_tools tool. If you need a tool whose schema is not currently visible (e.g., get_match_report, " +
        "get_horary_prediction, get_dasa_at_time, get_dasa_for_life), call search_tools first with a short query describing the need; " +
        "the matched tool's full schema will then appear on the next turn for you to invoke.",
    },
  );

  // ── Tool: predict_birth_time_range_ncc ──
  server.tool(
    "predict_birth_time_range_ncc",
    "Predict the single most likely birth-time range for a person who knows their birth date and place but not the exact birth time. " +
      "Requires birth coordinates + UTC offset plus nine body features (height, shape, hair, lips, nose, complexion, face shape, constitution, personality). " +
      "Collect ALL nine features from the user before calling this tool. " +
      "Runs the VedAstro NCC TopK machine-learning endpoint and returns only the highest-probability candidate so the caller gets one deterministic answer.",
    {
      birth_date: dateSchema.describe(
        "Birth date in DD/MM/YYYY format, day-first (e.g. '25/10/1992' = 25 October 1992).",
      ),
      location_name: locationNameSchema
        .optional()
        .describe("Optional birth place label for readability (e.g. 'Ipoh, Malaysia'). Coordinates and timezone are required separately."),
      latitude: latitudeSchema.describe("Birth latitude in decimal degrees (e.g. '4.5975' for Ipoh)."),
      longitude: longitudeSchema.describe("Birth longitude in decimal degrees (e.g. '101.0901' for Ipoh)."),
      timezone: timezoneSchema.describe("UTC offset at the birth place on the birth date, e.g. '+08:00' for Malaysia."),
      body_height: z
        .enum(NCC_BODY_HEIGHT_OPTIONS)
        .describe("Body height option. Allowed values: Short, Medium, Tall."),
      body_shape: z
        .enum(NCC_BODY_SHAPE_OPTIONS)
        .describe("Body shape option. Allowed values: Slim, Medium, Curvy, Athletic."),
      hair: z
        .enum(NCC_HAIR_OPTIONS)
        .describe("Hair texture/density option. Allowed values: Curly, Thin, Medium, Thick."),
      lips: z
        .enum(NCC_LIPS_OPTIONS)
        .describe("Lip fullness option. Allowed values: Thin, Medium, Thick."),
      nose: z
        .enum(NCC_NOSE_OPTIONS)
        .describe("Nose shape option. Allowed values: Snub, Medium, Straight, Big."),
      complexion: z
        .enum(NCC_COMPLEXION_OPTIONS)
        .describe("Skin complexion option. Allowed values: Brown, Dark, Fair, Ruddy, Swarthy."),
      face_shape: z
        .enum(NCC_FACE_SHAPE_OPTIONS)
        .describe("Face shape option. Allowed values: Long, Oval, Round, Square."),
      constitution: z
        .enum(NCC_CONSTITUTION_OPTIONS)
        .describe("Body constitution (Ayurvedic dosha type). Allowed values: Bilious (Pitta), Phlegmatic (Kapha), Windy (Vata)."),
      personality: z
        .enum(NCC_PERSONALITY_OPTIONS)
        .describe("Dominant personality trait. Allowed values: Active, Gentle, Jovial, Reserved, Versatile."),
    },
    { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    async ({ birth_date, location_name, latitude, longitude, timezone, body_height, body_shape, hair, lips, nose, complexion, face_shape, constitution, personality }) => {
      const { location, timezone: resolvedTimezone } = resolveBirthTimeContext({
        location_name, latitude, longitude, timezone,
      });

      const payload = await fetchNccTopK({
        birthDate: birth_date,
        location,
        timezone: resolvedTimezone,
        bodyHeight: body_height,
        bodyShape: body_shape,
        hair,
        lips,
        nose,
        complexion,
        faceShape: face_shape,
        constitution,
        personality,
        precisionHours: 2.5 / 60,
        modelType: "NCC",
        apiKey,
      }, apiFetch);
      const bestCandidate = normalizeNccTopCandidate(payload);

      return {
        content: [{ type: "text" as const, text: JSON.stringify(bestCandidate) }],
      };
    },
  );

  // ── Tool 2: get_horoscope_predictions ──
  server.tool(
    "get_horoscope_predictions",
    "Get a Vedic astrology horoscope reading for a person based on their birth time and location. " +
      "Returns the complete array of horoscope predictions from the VedAstro API. " +
      "Each prediction includes the text, nature, weight, and related astrological factors. " +
      "Uses the Raman Ayanamsa system.",
    {
      ...birthParamsSchema,
      query_text: z
        .string()
        .optional()
        .default("general life reading")
        .describe(
          "The user's question or focus area, used to make the summary query-aware. Pass the user's exact question verbatim when you have it (e.g. 'Will my career grow this year?', 'What does my chart say about marriage?'). Optional — omit it for a general reading; never invent a question the user did not ask.",
        ),
    },
    { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async ({ location_name, latitude, longitude, timezone, birth_time, birth_date, query_text }) => {
      const birth = resolveBirthTimeContext({ location_name, latitude, longitude, timezone });
      const { location } = birth;
      const url = `${VEDASTRO_API}/Calculate/HoroscopePredictions`;
      const res = await apiFetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(apiKey),
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        body: JSON.stringify({
          birthTime: buildTimeBody(location.latitude, location.longitude, birth_time, birth_date, birth.timezone),
          Ayanamsa: "RAMAN",
          sortByWeight: true,
        }),
      });

      if (res.status === 429) {
        throw new Error(
          "Rate limit exceeded (5 requests/minute on free tier). " +
            "Wait 60 seconds or upgrade to unlimited at https://vedastro.org/Pricing.html",
        );
      }
      if (!res.ok) {
        throw new Error(`VedAstro API error (horoscope): HTTP ${res.status}`);
      }

      const json = (await res.json()) as { Status: string; Payload: unknown };
      if (json.Status !== "Pass") {
        const detail = typeof json.Payload === "string" ? json.Payload : JSON.stringify(json.Payload);
        throw new Error(`VedAstro API error (horoscope): ${detail}`);
      }

      // Older or stricter agents may omit query_text entirely. A missing focus
      // area must never fail the tool.
      const focusText =
        typeof query_text === "string" && query_text.trim()
          ? query_text.trim()
          : "general life reading";

      const result = buildHoroscopePredictionResult(focusText, json.Payload);

      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
      };
    },
  );

  // ── Tool 3: get_match_report ──
  server.tool(
    "get_match_report",
    "Get a Vedic astrology compatibility/match report between two people. " +
      "Returns the full Kuta report including overall score, summary from API, and detailed prediction list. " +
      "Includes male and female partner information and factor-by-factor compatibility analysis. " +
      "GENDER MAPPING: This tool is positional. You must place the male partner's birth data in the male_* fields and the female partner's birth data in the female_* fields. " +
      "Do NOT guess gender from names or input order. If the user has not already stated which person is male and which is female, ASK them first, then map their data into the correct male_*/female_* fields and call this tool. " +
      "Uses the Raman Ayanamsa system.",
    {
      male_location_name: locationNameSchema
        .optional()
        .describe("Optional male partner's birth place label (e.g. 'Delhi, India')."),
      male_latitude: latitudeSchema.describe("Male partner's birth latitude in decimal degrees."),
      male_longitude: longitudeSchema.describe("Male partner's birth longitude in decimal degrees."),
      male_timezone: timezoneSchema.describe("Male partner's UTC offset at birth, e.g. '+05:30'."),
      male_birth_time: timeSchema.describe(
        "Male partner's birth time in HH:MM 24-hour format (e.g. '08:30').",
      ),
      male_birth_date: dateSchema.describe(
        "Male partner's birth date in DD/MM/YYYY format, day-first (e.g. '15/06/1990').",
      ),
      female_location_name: locationNameSchema
        .optional()
        .describe("Optional female partner's birth place label (e.g. 'Los Angeles, USA')."),
      female_latitude: latitudeSchema.describe("Female partner's birth latitude in decimal degrees."),
      female_longitude: longitudeSchema.describe("Female partner's birth longitude in decimal degrees."),
      female_timezone: timezoneSchema.describe("Female partner's UTC offset at birth, e.g. '-07:00'."),
      female_birth_time: timeSchema.describe(
        "Female partner's birth time in HH:MM 24-hour format (e.g. '14:20').",
      ),
      female_birth_date: dateSchema.describe(
        "Female partner's birth date in DD/MM/YYYY format, day-first (e.g. '22/09/1992').",
      ),
      query_text: z
        .string()
        .optional()
        .default("overall compatibility")
        .describe(
          "Optional focus area for the compatibility summary. Examples: 'overall compatibility' (default), 'marriage stability', 'emotional compatibility', 'long-term commitment', 'family harmony'.",
        ),
    },
    { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async ({
      male_location_name,
      male_latitude,
      male_longitude,
      male_timezone,
      male_birth_time,
      male_birth_date,
      female_location_name,
      female_latitude,
      female_longitude,
      female_timezone,
      female_birth_time,
      female_birth_date,
      query_text,
    }) => {
      const maleCtx = resolveBirthTimeContext({
        location_name: male_location_name, latitude: male_latitude, longitude: male_longitude, timezone: male_timezone,
      });
      const femaleCtx = resolveBirthTimeContext({
        location_name: female_location_name, latitude: female_latitude, longitude: female_longitude, timezone: female_timezone,
      });
      const url =
        `${VEDASTRO_API}/Calculate/MatchReport` +
        timeLocationPath(
          maleCtx.location.latitude,
          maleCtx.location.longitude,
          male_birth_time,
          male_birth_date,
          maleCtx.timezone,
        ) +
        timeLocationPath(
          femaleCtx.location.latitude,
          femaleCtx.location.longitude,
          female_birth_time,
          female_birth_date,
          femaleCtx.timezone,
        );

      const payload = await vedAstroFetch(url, apiKey, "match", apiFetch);

      const result = buildMatchReportResult(query_text ?? "overall compatibility", payload);

      return {
        content: [{ type: "text" as const, text: JSON.stringify(result) }],
      };
    },
  );

  // ── Tool 4: numerology prediction (primary + alias for compatibility) ──
  const NUMEROLOGY_PRIMARY_DESCRIPTION =
    "Analyze ONE name using the Chaldean numerology system. " +
      "Returns the name number, ruling planet, detailed prediction, and life-aspect " +
      "scores (Finance, Romance, Education, Health, Family, Growth, Career, " +
      "Reputation, Spirituality, Luck). " +
      "Call once per name. Works for: full person name, business name, project name, brand name, " +
      "house number (e.g. 'House 42'), or vehicle plate. " +
      "Pass the FULL name as a single string in the `name` field — do not split it, do not pass a list, " +
      "do not pass dates or birth times. To compare multiple names, call this tool once per name.";

  const ALIAS_SUFFIX = " (Alias of get_numerology_prediction — identical behaviour. Pick one; do not call both for the same name.)";

  const registerNumerologyTool = (toolName: string, description: string) =>
    server.tool(
      toolName,
      description,
      {
        name: z
          .string()
          .min(1, "name cannot be empty.")
          .max(255, "name must be 255 characters or fewer.")
          .refine((s) => s.trim().length > 0, "name cannot be only whitespace.")
          .describe(
            "The single full name to analyse. Examples: 'John Smith', 'Acme Corporation', 'House 42', 'Project Apollo'. " +
              "Pass the entire name as one string — do NOT split into first/last, do NOT pass a list of names, " +
              "do NOT pass a date or number-only value unless that IS the whole name (e.g. 'House 42'). " +
              "Call the tool again for each additional name you need to analyse.",
          ),
      },
      { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      async ({ name }) => {
        const url = `${VEDASTRO_API}/Calculate/NameNumberPrediction/FullName/${encodeURIComponent(name)}`;
        const payload = await vedAstroFetch(url, apiKey, "numerology", apiFetch);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(payload) }],
        };
      },
    );
  registerNumerologyTool("get_numerology_prediction", NUMEROLOGY_PRIMARY_DESCRIPTION);
  registerNumerologyTool("numerology_prediction", NUMEROLOGY_PRIMARY_DESCRIPTION + ALIAS_SUFFIX);

  // ── Tool 6: get_current_transits ──
  server.tool(
    "get_current_transits",
    "Get the CURRENT (live, computed at call time) planetary transit (Gochara) positions for all 7 Vedic planets " +
      "relative to a person's birth chart. Returns each planet's current zodiac sign, " +
      "Ashtakvarga Bindu score (0-8, higher is more favorable), " +
      "Sarvashtakavarga score, Kaksha lord, and Kaksha score. " +
      "The check time is always 'now' (current UTC) — there is no parameter to choose a past or future date. " +
      "Uses the Raman Ayanamsa system.",
    { ...birthParamsSchema },
    { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async ({ location_name, latitude, longitude, timezone, birth_time, birth_date }) => {
      const ctx = resolveBirthTimeContext({ location_name, latitude, longitude, timezone });
      const { location } = ctx;
      // Build current UTC time for the check
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const nowTime = `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}`;
      const nowDate = `${pad(now.getUTCDate())}/${pad(now.getUTCMonth() + 1)}/${now.getUTCFullYear()}`;

      const url = `${VEDASTRO_API}/Calculate/GocharaKakshas`;
      const res = await apiFetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(apiKey),
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        body: JSON.stringify({
          checkTime: buildTimeBody(location.latitude, location.longitude, nowTime, nowDate, "+00:00"),
          birthTime: buildTimeBody(location.latitude, location.longitude, birth_time, birth_date, ctx.timezone),
          Ayanamsa: "RAMAN",
        }),
      });

      if (res.status === 429) {
        throw new Error(
          "Rate limit exceeded (5 requests/minute on free tier). " +
            "Wait 60 seconds or upgrade to unlimited at https://vedastro.org/Pricing.html",
        );
      }
      if (!res.ok) {
        throw new Error(`VedAstro API error (transits): HTTP ${res.status}`);
      }

      const json = (await res.json()) as { Status: string; Payload: unknown };
      if (json.Status !== "Pass") {
        const detail = typeof json.Payload === "string" ? json.Payload : JSON.stringify(json.Payload);
        throw new Error(`VedAstro API error (transits): ${detail}`);
      }

      return {
        content: [{ type: "text" as const, text: JSON.stringify(json.Payload) }],
      };
    },
  );

  registerDasaTools(server, apiKey, { fetch: apiFetch });
  registerHoraryTool(server, apiKey, apiFetch);
  registerToolMetadataResource(server);

  return server;
}
