const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

export function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) {
    throw new Error(`Invalid email address: ${JSON.stringify(raw)}`);
  }
  return email;
}

export function parseTimestamp(raw: string): Date {
  const match = TIMESTAMP_PATTERN.exec(raw.trim());
  if (!match) throw new Error("not an ISO 8601 date or datetime");
  const [, year, month, day, hour = "00", minute = "00", second = "00", fraction = "", zone = "Z"] = match;
  const offset = /^[+-]\d{4}$/.test(zone) ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone.toUpperCase();
  const value = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${fraction}${offset}`);
  if (Number.isNaN(value.getTime())) throw new Error("not a real calendar date");
  const dayCheck = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (dayCheck.getUTCMonth() !== Number(month) - 1) throw new Error("not a real calendar date");
  return value;
}

export function toIso(value: Date | null): string | null {
  if (value === null) return null;
  return value.toISOString().replace(".000Z", "Z");
}
