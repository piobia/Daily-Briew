/**
 * Dane usługodawcy / administratora do regulaminu i polityki prywatności (z wpisu CEIDG).
 * Adres: Aleja Róż 10, 05-410 Józefów (podany przez Piotra 2026-12-18).
 */
export const ADMIN = {
  /** Pełna nazwa z CEIDG. */
  company: "Piotr Biaduń CertiSec",
  nip: "7162740914",
  regon: "540180372",
  address: "Aleja Róż 10, 05-410 Józefów",
  email: "biuro@certisec.net",
  /** Krótko, do zdań w tekście. */
  name: "Piotr Biaduń prowadzący działalność gospodarczą pod firmą Piotr Biaduń CertiSec",
};

/** Jedna linijka z pełnymi danymi (regulamin, polityka prywatności). */
export const ADMIN_LINE = `${ADMIN.name}, ${ADMIN.address}, NIP ${ADMIN.nip}, REGON ${ADMIN.regon}, e-mail ${ADMIN.email}`;
