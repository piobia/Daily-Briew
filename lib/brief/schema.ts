import { z } from "zod";

/**
 * Odpowiedź modelu (structured output). Model podaje tylko odnośniki (m1, e2),
 * a konto, nadawcę i ważność dopisuje kod z własnych danych, więc model
 * nie może ich pomylić ani wymyślić.
 */
export const modelBriefSchema = z.object({
  headline: z.string().describe("Jedno zdanie: najważniejsza rzecz dnia."),
  actionRequired: z
    .array(
      z.object({
        ref: z.string().describe("Odnośnik maila, np. m3."),
        ask: z.string().describe("Czego dotyczy prośba, jedno zdanie."),
        deadline: z.object({
          date: z.string().nullable().describe("Termin jako data ISO RRRR-MM-DD albo null."),
          text: z.string().describe("Termin słowami, np. „do piątku”, albo pusty tekst."),
        }),
      }),
    )
    .describe("Maile, które wymagają działania Piotra."),
  calendarNotes: z
    .array(z.object({ eventRef: z.string().describe("Odnośnik wydarzenia, np. e2."), note: z.string() }))
    .describe("Uwagi do wydarzeń. Godziny i konflikty liczy kod, tu tylko komentarz."),
  otherEmails: z
    .array(
      z.object({
        group: z.string().describe("Nazwa grupy, np. „Faktury i płatności”."),
        items: z.array(z.object({ ref: z.string(), summary: z.string().describe("Jedno zdanie streszczenia.") })),
      }),
    )
    .describe("Pozostałe maile pogrupowane tematycznie."),
  proposedActions: z
    .array(
      z.object({
        kind: z.enum(["create_event", "reply_draft", "reschedule"]),
        description: z.string().describe("Pytanie do Piotra, np. „Dodać spotkanie z Anną z maila o ofercie?”"),
        sourceRef: z.string().describe("Odnośnik maila albo wydarzenia, z którego wynika propozycja."),
        suggestedCommand: z.string().describe("Polecenie po polsku wstawiane do pola komendy, np. „Dodaj spotkanie z Anną w czwartek o 10:00”."),
      }),
    )
    .describe("Propozycje. Nic nie wykonują same."),
  script: z.object({
    intro: z.string(),
    actionRequired: z.string(),
    calendar: z.string(),
    otherEmails: z.string(),
    proposedActions: z.string(),
  }),
});

export type ModelBrief = z.infer<typeof modelBriefSchema>;
