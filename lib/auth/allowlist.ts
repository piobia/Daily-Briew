/** Czy adres jest na allowliście? Porównanie bez rozróżniania wielkości liter. */
export function isAllowed(email: string | undefined | null, allowlist: string[]): boolean {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  return allowlist.includes(e);
}
