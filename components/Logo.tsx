import { useId } from "react";

/** Ikona Briefly: fioletowy kwadrat, dymek z falą dźwięku i pomarańczowy zegar (ta sama co ikona aplikacji). */
export function LogoIcon({ className = "h-10 w-10", title }: { className?: string; title?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 512 512" className={className} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7c5cff" />
          <stop offset="1" stopColor="#3b2bb8" />
        </linearGradient>
        <linearGradient id={`${id}o`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffb347" />
          <stop offset="1" stopColor="#ff6a3d" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="112" fill={`url(#${id}g)`} />
      <path fill="#fff" d="M148 104h156a52 52 0 0 1 52 52v86a52 52 0 0 1-52 52H214l-82 66 12-66h4a52 52 0 0 1-52-52v-86a52 52 0 0 1 52-52Z"/>
      <g fill="#4b3bd6"><rect x="158" y="169" width="24" height="60" rx="12"/><rect x="202" y="144" width="24" height="110" rx="12"/><rect x="246" y="161" width="24" height="76" rx="12"/></g>
      <circle cx="356" cy="352" r="96" fill={`url(#${id}o)`} stroke="#fff" strokeWidth="16"/>
      <g stroke="#fff" strokeWidth="16" strokeLinecap="round" fill="none"><path d="M356 352V292"/><path d="M356 352l44 26"/></g>
      <circle cx="356" cy="352" r="11" fill="#fff"/>
    </svg>
  );
}

/** Dymek z falą dźwięku: znaczek powiadomień i znak wodny w tle. */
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
export function Brand({ size = "md" }: { size?: "md" | "lg" }) {
  const big = size === "lg";
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoIcon className={`shadow-sm ${big ? "h-12 w-12" : "h-10 w-10"} rounded-2xl`} />
      <span className={`font-semibold tracking-tight ${big ? "text-3xl" : "text-2xl"}`}>
        Brief<span className="text-orange-500">ly</span>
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
