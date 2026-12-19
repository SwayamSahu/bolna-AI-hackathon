import { parsePhoneNumberWithError, type CountryCode } from "libphonenumber-js/min";

export const DEFAULT_COUNTRY: CountryCode = "IN";

export type PhoneResult = { ok: true; e164: string } | { ok: false; error: string };

/** Normalises a national or international number to E.164. */
export function normalizePhone(raw: string, country: string = DEFAULT_COUNTRY): PhoneResult {
  const input = (raw ?? "").trim();
  if (!input) return { ok: false, error: "Mobile number is required." };
  try {
    const parsed = parsePhoneNumberWithError(input, (country || DEFAULT_COUNTRY) as CountryCode);
    if (!parsed.isValid()) return { ok: false, error: "That number doesn't look valid for the selected country." };
    return { ok: true, e164: parsed.number };
  } catch {
    return { ok: false, error: "That number doesn't look valid for the selected country." };
  }
}

/** "+91 98xxx xx001" style display that hides the middle digits in lists. */
export function maskPhone(e164: string): string {
  if (e164.length < 8) return e164;
  return `${e164.slice(0, 3)} ${"•".repeat(Math.max(0, e164.length - 7))}${e164.slice(-4)}`;
}

export function formatPhone(e164: string): string {
  try {
    return parsePhoneNumberWithError(e164).formatInternational();
  } catch {
    return e164;
  }
}
