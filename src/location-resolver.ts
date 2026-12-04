// Offline location/timezone handling for the customer MCP server.
//
// The customer MCP may only call the customer API (Calculate + API-key validation), so it
// cannot geocode a place name or resolve a timezone offset through a website API. Callers
// therefore supply decimal-degree coordinates and the ±HH:MM UTC offset themselves; this module
// turns those validated fields into the shapes the Calculate requests need.

export type ResolvedLocation = {
  name: string;
  latitude: string;
  longitude: string;
};

export type BirthTimeContext = {
  location: ResolvedLocation;
  timezone: string;
};

export type QueryTimeContext = {
  location: ResolvedLocation;
  timezone: string;
  normalized_query_time: string;
  normalized_query_date: string;
};

export type BirthParams = {
  location_name?: string;
  latitude: string;
  longitude: string;
  timezone: string;
};

function toLocation(name: string | undefined, latitude: string, longitude: string): ResolvedLocation {
  const label = String(name ?? "").trim();
  return { name: label || "Birth", latitude, longitude };
}

/** Coerces the validated birth fields into the Calculate Time/Location shape (no network). */
export function resolveBirthTimeContext(params: BirthParams): BirthTimeContext {
  return {
    location: toLocation(params.location_name, params.latitude, params.longitude),
    timezone: params.timezone,
  };
}

/**
 * Query-time context for horary. When the caller omits the query moment it means "now": the
 * current UTC wall clock with the birth coordinates and a UTC offset.
 */
export function resolveQueryTimeContext(params: {
  query_location_name?: string;
  latitude: string;
  longitude: string;
  query_timezone?: string;
  query_date?: string;
  query_time?: string;
}): QueryTimeContext {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const query_time = params.query_time ?? `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}`;
  const query_date =
    params.query_date ?? `${pad(now.getUTCDate())}/${pad(now.getUTCMonth() + 1)}/${now.getUTCFullYear()}`;
  // Omitting the query offset means "now" (UTC). A supplied date/time must come with its offset.
  const timezone = params.query_timezone ?? "+00:00";

  return {
    location: toLocation(params.query_location_name, params.latitude, params.longitude),
    timezone,
    normalized_query_time: query_time,
    normalized_query_date: query_date,
  };
}
