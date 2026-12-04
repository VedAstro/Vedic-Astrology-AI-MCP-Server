// Shared Zod validators for MCP tool input schemas. Centralising format checks
// here ensures every tool that accepts a birth date / time / timezone /
// coordinate enforces the same contract, and that AI agents calling the tools
// see one canonical, unambiguous description for each field.
//
// Rejecting malformed input at the schema layer is preferable to letting it
// reach the VedAstro API: schema errors come back to the agent immediately
// with a precise reason, while API errors surface as opaque HTTP failures.

import { z } from "zod";

const DATE_REGEX = /^(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/\d{4}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIMEZONE_REGEX = /^[+-](0\d|1[0-4]):[0-5]\d$/;
const DECIMAL_STRING_REGEX = /^-?\d+(\.\d+)?$/;

export const dateSchema = z
  .string()
  .regex(
    DATE_REGEX,
    "Date must be DD/MM/YYYY (day-first, e.g. '25/10/1992' for 25 October 1992). NOT month-first.",
  );

export const timeSchema = z
  .string()
  .regex(
    TIME_REGEX,
    "Time must be HH:MM in 24-hour format (e.g. '14:30' or '08:05'). Hours 00-23, minutes 00-59.",
  );

export const timezoneSchema = z
  .string()
  .regex(
    TIMEZONE_REGEX,
    "Timezone must be ±HH:MM with sign and colon (e.g. '+05:30' for India, '-05:00' for US Eastern, '+00:00' for UTC).",
  );

export const latitudeSchema = z
  .string()
  .regex(DECIMAL_STRING_REGEX, "Latitude must be a decimal-degree string (e.g. '19.0760').")
  .refine(
    (s) => {
      const n = Number.parseFloat(s);
      return Number.isFinite(n) && n >= -90 && n <= 90;
    },
    "Latitude must be between -90 and 90 (decimal degrees).",
  );

export const longitudeSchema = z
  .string()
  .regex(DECIMAL_STRING_REGEX, "Longitude must be a decimal-degree string (e.g. '72.8777').")
  .refine(
    (s) => {
      const n = Number.parseFloat(s);
      return Number.isFinite(n) && n >= -180 && n <= 180;
    },
    "Longitude must be between -180 and 180 (decimal degrees).",
  );

export const locationNameSchema = z
  .string()
  .min(2, "Location name must be at least 2 characters.")
  .describe(
    "Optional human-readable place label (e.g. 'Mumbai, India') used only in the output. " +
      "Coordinates and the UTC offset must be supplied separately.",
  );

// Reusable raw-shape fragment for the standard birth-data block. Spread it into a tool's input
// shape: `{ ...birthParamsSchema, query_text: ... }`.
//
// The customer MCP only calls the customer API, which does not geocode or resolve timezones, so
// the caller provides decimal-degree coordinates and the UTC offset at the birth moment.
export const birthParamsSchema = {
  location_name: locationNameSchema
    .optional()
    .describe(
      "Optional birth place label for readability (e.g. 'Mumbai, India'). The API needs coordinates and a timezone, not the name.",
    ),
  latitude: latitudeSchema.describe(
    "Birth latitude in decimal degrees (e.g. '19.0760' for Mumbai).",
  ),
  longitude: longitudeSchema.describe(
    "Birth longitude in decimal degrees (e.g. '72.8777' for Mumbai).",
  ),
  timezone: timezoneSchema.describe(
    "UTC offset at the birth location on the birth date, as ±HH:MM (e.g. '+05:30' for India, '-05:00' for US Eastern, '+00:00' for UTC).",
  ),
  birth_time: timeSchema.describe(
    "Birth time in HH:MM 24-hour format (e.g. '14:30' for 2:30 PM, '08:05' for 8:05 AM). Local clock time at the birth location.",
  ),
  birth_date: dateSchema.describe(
    "Birth date in DD/MM/YYYY format, day-first (e.g. '25/10/1992' = 25 October 1992). Day-month-year, NEVER month-first.",
  ),
};
