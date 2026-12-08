// Normalises a phone number into E.164-ish form: "+" followed by digits only.
// Keeps things simple and predictable for storage + WhatsApp delivery.
export function normalizePhone(raw, countryCode) {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return null;
  const cc = countryCode ? String(countryCode).replace(/\D/g, '') : '';
  // If the caller supplied a country code and the number isn't already
  // prefixed with it, prepend it.
  if (cc && !digits.startsWith(cc)) {
    digits = cc + digits;
  }
  return `+${digits}`;
}

// Very small helper for building legal-ish display values.
export function isEmail(value) {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
