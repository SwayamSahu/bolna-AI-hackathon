import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/mobile";

export const DEFAULT_COUNTRY: CountryCode = "IN";

export type PhoneResult = { ok: true; e164: string } | { ok: false; error: string };

/** Removes formatting people type or paste: spaces, dashes, dots, brackets; "00" → "+". */
function clean(raw: string): string {
  let t = (raw ?? "").trim().replace(/[\s\-().\u00a0]/g, "");
  if (t.startsWith("00")) t = `+${t.slice(2)}`;
  return t;
}

/**
 * Normalises a mobile number to E.164. Uses mobile-only metadata, so landlines and numbers of
 * the wrong length are rejected. Accepts national input ("98765 43210", "098765 43210") and
 * international input with or without "+" ("+91 98765 43210", "919876543210", "0091…").
 */
export function normalizePhone(raw: string, country: string = DEFAULT_COUNTRY): PhoneResult {
  const input = clean(raw);
  const cc = ((country || DEFAULT_COUNTRY).toUpperCase() as CountryCode) ?? DEFAULT_COUNTRY;
  if (!input) return { ok: false, error: "Mobile number is required." };
  if (!/^\+?\d+$/.test(input)) return { ok: false, error: "Use digits only, e.g. 98765 43210." };

  const candidates = input.startsWith("+") ? [input] : [input, `+${input}`];
  for (const candidate of candidates) {
    const parsed = parsePhoneNumberFromString(candidate, cc);
    if (parsed?.isValid()) return { ok: true, e164: parsed.number };
  }
  return {
    ok: false,
    error: cc === "IN" ? "Enter a valid 10-digit Indian mobile number, e.g. 98765 43210." : "That isn't a valid mobile number for the selected country.",
  };
}

/** "+91 •••••43210" style display that hides the middle digits in lists. */
export function maskPhone(e164: string): string {
  if (e164.length < 8) return e164;
  return `${e164.slice(0, 3)} ${"•".repeat(Math.max(0, e164.length - 7))}${e164.slice(-4)}`;
}

export function formatPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}
