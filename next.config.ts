import type { NextConfig } from "next";

/** Wersja w stopce: numer wdrożenia z GitHub Actions, skrót commitu i chwila budowania. */
const env = {
  NEXT_PUBLIC_APP_BUILD: process.env.APP_BUILD ?? "lokalna",
  NEXT_PUBLIC_APP_SHA: (process.env.APP_SHA ?? "").slice(0, 7),
  NEXT_PUBLIC_APP_BUILT_AT: new Date().toISOString(),
};

const nextConfig: NextConfig = {
  env,
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;
