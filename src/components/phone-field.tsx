"use client";

import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/mobile";
import { useState } from "react";
import { normalizePhone } from "@/lib/phone";

/** Regional-indicator flag emoji from a country code (deterministic on server and client). */
function flag(code: string): string {
  return String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

const POPULAR: CountryCode[] = ["IN", "AE", "US", "GB", "SG", "AU", "CA"];
let options: { code: CountryCode; label: string }[] | null = null;
function countryOptions() {
  if (options) return options;
  const all = getCountries().map((code) => ({ code, label: `${flag(code)} ${code} +${getCountryCallingCode(code)}` }));
  const popular = POPULAR.map((c) => all.find((o) => o.code === c)!).filter(Boolean);
  const rest = all.filter((o) => !POPULAR.includes(o.code)).sort((a, b) => a.code.localeCompare(b.code));
  options = [...popular, ...rest];
  return options;
}

export function PhoneField({
  defaultCountry,
  defaultNumber,
  serverError,
}: {
  defaultCountry: CountryCode;
  defaultNumber: string;
  serverError?: string;
}) {
  const [country, setCountry] = useState<CountryCode>(defaultCountry);
  const [number, setNumber] = useState(defaultNumber);
  const [touched, setTouched] = useState(Boolean(defaultNumber));

  const result = number.trim() ? normalizePhone(number, country) : null;

  function onNumberChange(value: string) {
    // A pasted international number selects its own country.
    const pasted = value.trim().startsWith("+") ? parsePhoneNumberFromString(value.replace(/[\s\-().]/g, "")) : undefined;
    if (pasted?.isValid() && pasted.country && pasted.country !== country) setCountry(pasted.country);
    setNumber(value.replace(/[^\d+\s\-().]/g, ""));
  }

  const error = serverError && !result?.ok ? serverError : touched && result && !result.ok ? result.error : null;

  return (
    <div>
      <div
        className={`flex w-full items-stretch overflow-hidden rounded-lg border bg-white focus-within:ring-2 ${
          error ? "border-red-400 focus-within:border-red-500 focus-within:ring-red-500/20" : "border-slate-300 focus-within:border-teal-600 focus-within:ring-teal-600/20"
        }`}
      >
        <label htmlFor="country" className="sr-only">
          Country code
        </label>
        <select
          id="country"
          name="country"
          value={country}
          onChange={(e) => setCountry(e.target.value as CountryCode)}
          className="w-[7.5rem] shrink-0 cursor-pointer border-0 border-r border-slate-200 bg-slate-50 py-2 pl-3 pr-7 text-sm text-slate-900 focus:outline-none"
        >
          {countryOptions().map((o) => (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ))}
        </select>
        <input
          id="phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          required
          maxLength={24}
          value={number}
          onChange={(e) => onNumberChange(e.target.value)}
          onBlur={() => setTouched(true)}
          placeholder={country === "IN" ? "98765 43210" : "Mobile number"}
          aria-invalid={Boolean(error)}
          aria-describedby="phone-status"
          className="min-w-0 flex-1 border-0 bg-transparent px-3 py-2 text-sm tracking-wide text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-0"
        />
      </div>
      <p id="phone-status" className={`mt-1 text-xs ${error ? "text-red-700" : result?.ok ? "text-teal-700" : "text-slate-500"}`} aria-live="polite">
        {error ? error : result?.ok ? `✓ The intake call will go to ${formatForDisplay(result.e164)}` : "Patient's mobile. You can also paste a number with its country code."}
      </p>
    </div>
  );
}

function formatForDisplay(e164: string) {
  // Spaced +CC XXXXX XXXXX for Indian numbers; plain E.164 elsewhere.
  return e164.startsWith("+91") && e164.length === 13 ? `+91 ${e164.slice(3, 8)} ${e164.slice(8)}` : e164;
}
