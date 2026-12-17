/** Znak DailyBrief: dymek z falą dźwięku (ten sam co ikona aplikacji i znaczek powiadomień). */
export function LogoMark({ className = "h-8 w-8", title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 96 96" className={className} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M23 10h50a15 15 0 0 1 15 15v28a15 15 0 0 1-15 15H44L21 88V67.6A15 15 0 0 1 8 53V25a15 15 0 0 1 15-15Z
           M28 28a3 3 0 0 0-3 3v14a3 3 0 0 0 6 0V31a3 3 0 0 0-3-3Z
           M41 20a3 3 0 0 0-3 3v32a3 3 0 0 0 6 0V23a3 3 0 0 0-3-3Z
           M54 25a3 3 0 0 0-3 3v22a3 3 0 0 0 6 0V28a3 3 0 0 0-3-3Z
           M67 31a3 3 0 0 0-3 3v9a3 3 0 0 0 6 0v-9a3 3 0 0 0-3-3Z"
      />
    </svg>
  );
}

/** Logo z napisem, na środku u góry ekranu. */
/** compact: na wąskich telefonach sam znak (w nagłówku jest obok kilka przycisków). */
export function Brand({ size = "md", compact = false }: { size?: "md" | "lg"; compact?: boolean }) {
  const big = size === "lg";
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className={`grid place-items-center rounded-2xl bg-gradient-to-br from-indigo-600 to-indigo-900 text-white shadow-sm ${big ? "h-12 w-12" : "h-10 w-10"}`}>
        <LogoMark className={big ? "h-8 w-8" : "h-6 w-6"} />
      </span>
      <span className={`font-semibold tracking-tight ${big ? "text-3xl" : "text-2xl"} ${compact ? "hidden min-[420px]:inline" : ""}`}>
        Daily<span className="text-indigo-700 dark:text-indigo-400">Brief</span>
      </span>
    </span>
  );
}

/** Duży, ledwo widoczny znak w tle. */
export function Watermark() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 grid place-items-center overflow-hidden">
      <LogoMark className="h-[70vmin] w-[70vmin] text-indigo-900/[0.05] dark:text-indigo-200/[0.05]" />
    </div>
  );
}
