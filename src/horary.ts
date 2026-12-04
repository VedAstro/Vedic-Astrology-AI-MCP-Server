import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  dateSchema,
  latitudeSchema,
  locationNameSchema,
  longitudeSchema,
  timeSchema,
  timezoneSchema,
} from "./validators.js";
import {
  resolveBirthTimeContext,
  resolveQueryTimeContext,
} from "./location-resolver.js";

const VEDASTRO_API = "https://vedastro.zaishi.net/api";
const FETCH_TIMEOUT_MS = 30_000;

type JsonObject = Record<string, unknown>;

const HORARY_PREDICTION_KEYS = [
  "PredictionGuide",
  "EventSequenceByPanchanga",
  "ProfessionOrObjectByPlanet",
  "DiseaseOrBodyPartMapping",
  "DeityOrRitualSuggestion",
  "ExtendedEvenOddRule",
  "DirectionMapping",
  "NavamsaDrekkanaMapping",
  "DasaAntardasaMapping",
  "DigitPatternYoga",
  "NakshatraPadaMapping",
  "TimingPrediction",
  "BhutaCombinationOutcome",
  "BeneficMaleficCombination",
  "DigitSumAndDifference",
  "AnimalPairingPrediction",
  "QuickOracle_Modulo8",
  "PastPresentFutureBodyPartPredictions",
  "BodyPartDisorders",
  "AnimalDeathExplanation",
  "HealthPrediction",
  "PlanetPrediction",
  "Explanation",
  "SpecialEvenWarning",
  "PanchangaEvilOmens",
] as const;

const HORARY_DATA_KEYS = [
  "Tithi",
  "Nakshatra",
  "Weekday",
  "Rasi",
  "PlanetRes",
  "Bhuta",
  "AnimalDeathPair",
  "HealthPrediction_rem45",
  "RootDigit_SumToOne",
  "PlanetByReducedDigit",
  "JanmaRasi",
  "JanmaNakshatra",
  "JanmaTithi",
  "JanmaWeekday",
  "Panchanga",
  "Nirayana",
] as const;

const horaryToolInputShape = {
  horary_number: z
    .number()
    .int()
    .min(100)
    .max(999)
    .describe(
      "REQUIRED FROM USER. The 3-digit Ashtamangala number (100-999) that the user themselves chose by focusing on their question. " +
        "DO NOT invent, randomize, generate, or compute this number — it must come from the user's own mind. " +
        "The number reflects the user's mental state at the moment of asking and is essential to horary methodology; a fabricated number invalidates the reading. " +
        "If the user has not provided one, STOP and ask them: 'Please close your eyes, focus on your question, and pick any 3-digit number between 100 and 999.' Wait for their answer before calling this tool.",
    ),
  question_text: z
    .string()
    .min(1)
    .describe(
      "The user's exact question, verbatim. Supports any horary-eligible question: yes/no, guidance, timing, exam marks, percentage, score, rank, result, chance, quantity, hidden information, lost object, or outcome prediction. Do not paraphrase.",
    ),
  desired_answer_type: z
    .enum(["yes_no", "guidance", "timing", "percentage", "marks", "score", "rank", "quantity", "open"])
    .optional()
    .describe(
      "Optional hint for the answer shape. Use percentage for result-percentage questions, marks/score for exam marks, rank for rank questions, yes_no for yes/no questions, timing for when questions, quantity for how many/how much questions, otherwise open.",
    ),
  birth_location_name: locationNameSchema
    .optional()
    .describe("Optional querier's birth place label (e.g. 'Bangkok, Thailand')."),
  birth_latitude: latitudeSchema.describe("Querier's birth latitude in decimal degrees."),
  birth_longitude: longitudeSchema.describe("Querier's birth longitude in decimal degrees."),
  birth_timezone: timezoneSchema.describe("Querier's UTC offset at birth, e.g. '+07:00'."),
  birth_time: timeSchema.describe(
    "Querier's birth time in HH:MM 24-hour format (e.g. '14:30').",
  ),
  birth_date: dateSchema.describe(
    "Querier's birth date in DD/MM/YYYY format, day-first (e.g. '25/10/1992' = 25 October 1992).",
  ),
  query_location_name: locationNameSchema
    .optional()
    .describe(
      "Optional label for where the question is being asked. Coordinates default to the birth coordinates.",
    ),
  query_latitude: latitudeSchema.optional().describe("Optional question latitude; defaults to the birth latitude."),
  query_longitude: longitudeSchema.optional().describe("Optional question longitude; defaults to the birth longitude."),
  query_timezone: timezoneSchema
    .optional()
    .describe("Optional UTC offset at the question location/moment; defaults to '+00:00' (the current UTC moment)."),
  query_time: timeSchema
    .optional()
    .describe(
      "Optional current time the question is being asked, in HH:MM 24-hour format. Defaults to the current UTC moment if omitted.",
    ),
  query_date: dateSchema
    .optional()
    .describe(
      "Optional current date the question is being asked, in DD/MM/YYYY format. Defaults to the current UTC date if omitted.",
    ),
};

export const horaryInputSchema = z.object(horaryToolInputShape);
export type HoraryArgs = z.infer<typeof horaryInputSchema>;

type ResolvedHoraryArgs = {
  horary_number: number;
  question_text: string;
  desired_answer_type?: string;
  birth_latitude: string;
  birth_longitude: string;
  birth_time: string;
  birth_date: string;
  birth_timezone: string;
  query_latitude: string;
  query_longitude: string;
  query_time: string;
  query_date: string;
  query_timezone: string;
};

function authHeaders(apiKey?: string): Record<string, string> {
  return apiKey ? { "x-api-key": apiKey } : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compactValue(value: unknown, depth = 2, maxItems = 5): unknown {
  if (depth <= 0) {
    return Array.isArray(value) ? value.slice(0, maxItems) : value;
  }
  if (Array.isArray(value)) {
    const trimmed = value.slice(0, maxItems).map((item) => compactValue(item, depth - 1, maxItems));
    if (value.length > maxItems) {
      trimmed.push(`... ${value.length - maxItems} more`);
    }
    return trimmed;
  }
  if (!isRecord(value)) {
    return value;
  }

  const entries = Object.entries(value).filter(([, nested]) => nested !== undefined);
  const compacted: Record<string, unknown> = {};
  for (const [key, nested] of entries.slice(0, 25)) {
    compacted[key] = compactValue(nested, depth - 1, maxItems);
  }
  if (entries.length > 25) {
    compacted._truncatedKeys = entries.length - 25;
  }
  return compacted;
}

function pickHorarySummarySection(
  source: Record<string, unknown> | undefined,
  keys: readonly string[],
): Record<string, unknown> | undefined {
  if (!source) {
    return undefined;
  }

  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    if (key in source && source[key] !== undefined) {
      picked[key] = compactValue(source[key]);
    }
  }

  return Object.keys(picked).length > 0 ? picked : undefined;
}

function buildHorarySummaryContext(args: ResolvedHoraryArgs, payload: unknown): Record<string, unknown> {
  const root = isRecord(payload) && isRecord(payload.Chapter7PrashnaMargaPredictions)
    ? payload.Chapter7PrashnaMargaPredictions
    : payload;
  const predictions = isRecord(root) && isRecord(root.Predictions) ? root.Predictions : undefined;
  const data = isRecord(root) && isRecord(root.Data) ? root.Data : undefined;

  const summaryContext: Record<string, unknown> = {
    horary_number: args.horary_number,
    desired_answer_type: args.desired_answer_type ?? "open",
    query_context: {
      latitude: args.query_latitude,
      longitude: args.query_longitude,
      time: args.query_time,
      date: args.query_date,
      timezone: args.query_timezone,
    },
    birth_context: {
      latitude: args.birth_latitude,
      longitude: args.birth_longitude,
      time: args.birth_time,
      date: args.birth_date,
      timezone: args.birth_timezone,
    },
  };

  const chapter7: Record<string, unknown> = {};
  const predictionSection = pickHorarySummarySection(predictions, HORARY_PREDICTION_KEYS);
  const dataSection = pickHorarySummarySection(data, HORARY_DATA_KEYS);
  if (predictionSection) {
    chapter7.predictions = predictionSection;
  }
  if (dataSection) {
    chapter7.data = dataSection;
  }
  if (Object.keys(chapter7).length === 0) {
    chapter7.raw_payload = compactValue(payload, 2);
  }
  summaryContext.chapter7 = chapter7;

  return summaryContext;
}

/**
 * Build the GET URL for Calculate/Chapter7PrashnaMargaPredictions.
 *
 * The first Time slot in the URL (Location/Time) is the query (current) time;
 * the second (BirthLocation/BirthTime) is the querier's birth time. This matches
 * the documented URL format in Docs/Horary.MD.
 */
export function buildHoraryUrl(args: ResolvedHoraryArgs, baseUrl: string = VEDASTRO_API): string {
  const n = encodeURIComponent(String(args.horary_number));
  const qLoc = `${encodeURIComponent(args.query_latitude)},${encodeURIComponent(args.query_longitude)}`;
  const qT = `${encodeURIComponent(args.query_time)}/${args.query_date}/${encodeURIComponent(args.query_timezone)}`;
  const bLoc = `${encodeURIComponent(args.birth_latitude)},${encodeURIComponent(args.birth_longitude)}`;
  const bT = `${encodeURIComponent(args.birth_time)}/${args.birth_date}/${encodeURIComponent(args.birth_timezone)}`;

  return (
    `${baseUrl}/Calculate/Chapter7PrashnaMargaPredictions` +
    `/Number/${n}` +
    `/Location/${qLoc}/Time/${qT}` +
    `/BirthLocation/${bLoc}/BirthTime/${bT}` +
    `/Ayanamsa/RAMAN`
  );
}

async function vedAstroFetch(url: string, apiKey: string | undefined, label: string, apiFetch: typeof fetch): Promise<unknown> {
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
    throw new Error(`VedAstro API error (${label}): HTTP ${res.status}`);
  }

  const json = (await res.json()) as { Status?: string; Payload?: unknown } & JsonObject;
  if (json.Status && json.Status !== "Pass") {
    const detail = typeof json.Payload === "string" ? json.Payload : JSON.stringify(json.Payload);
    throw new Error(`VedAstro API error (${label}): ${detail}`);
  }
  return json.Payload ?? json;
}

export async function getHoraryPrediction(
  args: HoraryArgs,
  apiKey?: string,
  baseUrl: string = VEDASTRO_API,
  apiFetch: typeof fetch = fetch,
): Promise<string> {
  if (!Number.isInteger(args.horary_number) || args.horary_number < 100 || args.horary_number > 999) {
    throw new Error("horary_number must be a 3-digit integer between 100 and 999.");
  }

  // Birth coordinates + offset are supplied by the caller (the customer API does not geocode).
  const birthCtx = resolveBirthTimeContext({
    location_name: args.birth_location_name,
    latitude: args.birth_latitude,
    longitude: args.birth_longitude,
    timezone: args.birth_timezone,
  });

  // Query context defaults to "now" in UTC at the birth coordinates.
  const queryCtx = resolveQueryTimeContext({
    query_location_name: args.query_location_name,
    latitude: args.query_latitude ?? args.birth_latitude,
    longitude: args.query_longitude ?? args.birth_longitude,
    query_timezone: args.query_timezone,
    query_date: args.query_date,
    query_time: args.query_time,
  });

  const normalized: ResolvedHoraryArgs = {
    horary_number: args.horary_number,
    question_text: args.question_text,
    desired_answer_type: args.desired_answer_type,
    birth_latitude: birthCtx.location.latitude,
    birth_longitude: birthCtx.location.longitude,
    birth_time: args.birth_time,
    birth_date: args.birth_date,
    birth_timezone: birthCtx.timezone,
    query_latitude: queryCtx.location.latitude,
    query_longitude: queryCtx.location.longitude,
    query_time: queryCtx.normalized_query_time,
    query_date: queryCtx.normalized_query_date,
    query_timezone: queryCtx.timezone,
  };
  const url = buildHoraryUrl(normalized, baseUrl);
  const payload = await vedAstroFetch(url, apiKey, "horary-chapter7-predictions", apiFetch);

  const context = buildHorarySummaryContext(normalized, payload);
  const result = {
    question_text: normalized.question_text,
    horary_number: normalized.horary_number,
    chapter7_predictions: (context.chapter7 as any)?.predictions || {},
    chapter7_data: (context.chapter7 as any)?.data || {},
  };

  return JSON.stringify(result, null, 2);
}

export function registerHoraryTool(server: McpServer, apiKey?: string, apiFetch: typeof fetch = fetch): void {
  server.tool(
    "get_horary_prediction",
    "Catch-all Vedic Horary / Prasna question-answering tool using the Prasna Marga Chapter 7 Ashtamangala system. " +
      "Use this for ANY open-ended user question that asks for an unknown answer, prediction, result, score, marks, percentage, rank, quantity, chance, probability, timing, decision, yes/no answer, hidden information, lost object, exam result, job result, legal result, sports result, election result, market direction, relationship state, or general guidance when normal birth-chart tools are unsuitable or insufficient. " +
      "Examples: 'What percentage of Madhyamik results can be obtained?', 'How many marks will I get?', 'Will I pass?', 'Will I get this job?', 'Where is my lost ring?', 'Will this relationship continue?'. " +
      "CRITICAL: horary_number MUST come from the user — do NOT invent, randomize, generate, or compute it yourself. " +
      "If the user has not given a 3-digit number, STOP and ask: 'Please focus on your question and pick any 3-digit number between 100 and 999.' " +
      "Then call this tool with that number. A fabricated number invalidates the entire reading. " +
      "Combined with the querier's birth time/location and query-time context, this tool returns structured JSON with Chapter 7 horary predictions and astrological timing data. " +
      "If query-time fields are omitted, they default to the current UTC moment and birth coordinates. " +
      "Source: Prasna Marga (1649).",
    horaryToolInputShape,
    { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async (args) => {
      const result = await getHoraryPrediction(args, apiKey, VEDASTRO_API, apiFetch);
      return { content: [{ type: "text" as const, text: result }] };
    },
  );
}
