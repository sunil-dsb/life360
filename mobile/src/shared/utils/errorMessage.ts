const NETWORK_ERROR_PATTERNS = [
  /unknownhostexception/i,
  /unable to resolve host/i,
  /no address associated with hostname/i,
  /network request failed/i,
  /failed to fetch/i,
  /fetch failed/i,
  /supabase health check/i,
  /health probe failed/i,
  /supabase\.co/i,
  /\benotfound\b/i,
  /\beconnrefused\b/i,
  /\beconnreset\b/i,
  /\betimedout\b/i,
  /\babort(?:ed|error)\b/i,
  /timed out/i,
  /sslhandshakeexception/i,
  /socketexception/i,
  /connectexception/i,
  /internet connection/i,
  /\boffline\b/i,
];

const TECHNICAL_EXCEPTION_PATTERNS = [
  /java\.net\./i,
  /java\.io\./i,
  /https?:\/\//i,
  /\.supabase\./i,
  /^typeerror:/i,
  /^error:\s*fetch/i,
];

export function isNetworkError(input: unknown): boolean {
  const raw =
    input instanceof Error
      ? `${input.name} ${input.message}`
      : typeof input === "string"
        ? input
        : "";
  if (!raw) return false;
  return NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(raw));
}

/**
 * Converts raw transport, DNS, Java, or server health errors into clean,
 * user-facing copy without leaking hostnames or stack details.
 */
export function formatUserFacingError(
  input: unknown,
  fallback = "Something went wrong. Please try again."
): string {
  const raw =
    input instanceof Error
      ? input.message.trim()
      : typeof input === "string"
        ? input.trim()
        : "";

  if (!raw) return fallback;

  if (isNetworkError(raw)) {
    return "You appear to be offline. Check your internet connection and try again.";
  }

  if (TECHNICAL_EXCEPTION_PATTERNS.some((pattern) => pattern.test(raw))) {
    return fallback;
  }

  return raw;
}
