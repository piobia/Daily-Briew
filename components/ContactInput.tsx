"use client";
import { useEffect, useState } from "react";
import { loadContacts, matchContacts, type Contact } from "@/lib/client/contacts";

/**
 * Pole e-mail z podpowiedziami z poczty i kalendarza. `multi`: kilka adresów po przecinku,
 * podpowiedź dotyczy ostatniego.
 */
export function ContactInput({
  value,
  onChange,
  multi = false,
  className,
  placeholder,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  multi?: boolean;
  className: string;
  placeholder: string;
  label: string;
}) {
  const [list, setList] = useState<Contact[]>([]);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    loadContacts().then(setList);
  }, []);
  const parts = multi ? value.split(/,\s*/) : [value];
  const last = parts[parts.length - 1] ?? "";
  const hits = focus ? matchContacts(list, last).filter((c) => c.email !== last.trim().toLowerCase()) : [];

  function pick(c: Contact) {
    onChange(multi ? [...parts.slice(0, -1), c.email].join(", ") + ", " : c.email);
    if (!multi) setFocus(false);
  }

  return (
    <div className="space-y-1">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocus(true)}
        onBlur={() => setTimeout(() => setFocus(false), 150)}
        placeholder={placeholder}
        aria-label={label}
        inputMode="email"
        autoComplete="off"
        className={className}
      />
      {hits.length > 0 && (
        <ul className="overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-sm dark:border-slate-700 dark:bg-slate-900" role="listbox" aria-label="Podpowiedzi kontaktów">
          {hits.map((c) => (
            <li key={c.email}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c)} className="block w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800">
                {c.name ? <span className="font-medium">{c.name} </span> : null}
                <span className="text-slate-500">{c.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
