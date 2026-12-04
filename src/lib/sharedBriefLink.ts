/**
 * Parse a pasted FlightScore shared-brief link (`https://flightscore.ai/shared/<id>`)
 * or raw capability ID for Phase 3 zero-auth route import.
 */

const SHARED_ID_RE = /^[A-Za-z0-9_-]{10,32}$/;

export function parseSharedBriefId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;

  if (SHARED_ID_RE.test(trimmed)) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed);
    const match = url.pathname.match(/\/shared\/([A-Za-z0-9_-]{10,32})(?:\/|$)/);
    if (match?.[1]) return match[1];
    const hashMatch = url.hash.match(/\/shared\/([A-Za-z0-9_-]{10,32})(?:\/|$)/);
    if (hashMatch?.[1]) return hashMatch[1];
  } catch {
    const partial = trimmed.match(/\/shared\/([A-Za-z0-9_-]{10,32})(?:[/?#]|$)/);
    if (partial?.[1]) return partial[1];
  }

  return null;
}
