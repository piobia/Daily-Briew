/**
 * Czasem model wypisuje w odpowiedzi kawałek własnego formatowania (np. „antml:response”
 * albo znacznik w nawiasach ostrych). To nie jest treść: usuwamy to przed pokazaniem,
 * przeczytaniem na głos i zapisaniem w historii (żeby model nie powtarzał tego dalej).
 */
const TOKEN = /<\/?\s*(?:antml:[\w:-]*|response|reply|answer|assistant)\b[^>]*>|\bantml:[\w:-]+>?/gi;

export function stripMarkup(text: string): string {
  return text.replace(TOKEN, "").replace(/[ \t]{2,}/g, " ");
}

const PREFIX = "antml:";

/** Ile znaków z końca bufora może być początkiem znacznika (trzymamy je do następnego kawałka). */
function pendingTail(buf: string): number {
  const lt = buf.lastIndexOf("<");
  if (lt >= 0 && !buf.slice(lt).includes(">") && buf.length - lt <= 40) return buf.length - lt;
  for (let n = Math.min(PREFIX.length + 20, buf.length); n > 0; n--) {
    const tail = buf.slice(buf.length - n).toLowerCase();
    // „antm”, „antml:resp”… na końcu: może to być początek znacznika.
    if (PREFIX.startsWith(tail) || (tail.startsWith(PREFIX) && /^[\w:-]*$/.test(tail.slice(PREFIX.length)))) return n;
  }
  return 0;
}

/** Filtr dla strumienia: zwraca funkcję na kolejne kawałki i `flush` na koniec. */
export function markupFilter(out: (text: string) => void) {
  let buf = "";
  let started = false;
  const send = (t: string) => {
    let clean = stripMarkup(t);
    if (!started) clean = clean.replace(/^\s+/, "");
    if (!clean) return;
    started = true;
    out(clean);
  };
  return {
    push(delta: string) {
      buf += delta;
      const hold = pendingTail(buf);
      const ready = buf.slice(0, buf.length - hold);
      buf = buf.slice(buf.length - hold);
      if (ready) send(ready);
    },
    flush() {
      const rest = buf;
      buf = "";
      if (rest) send(rest);
    },
  };
}
