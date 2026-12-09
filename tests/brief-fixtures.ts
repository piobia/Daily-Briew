import type { ModelResponse } from "@/lib/brief/model";
import type { ModelBrief } from "@/lib/brief/schema";

export const validBrief: ModelBrief = {
  headline: "Odpowiedz Annie w sprawie oferty.",
  actionRequired: [{ ref: "m1", ask: "Potwierdzić ofertę", deadline: { date: "2026-12-11", text: "do piątku" } }],
  calendarNotes: [{ eventRef: "e1", note: "Przygotuj liczby z oferty." }],
  otherEmails: [{ group: "Faktury", items: [{ ref: "m2", summary: "Faktura za hosting." }] }],
  proposedActions: [{ kind: "create_event", description: "Dodać spotkanie z Anną?", sourceRef: "m1", suggestedCommand: "Dodaj spotkanie z Anną w piątek o 10:00" }],
  script: { intro: "Dzień dobry.", actionRequired: "Anna czeka na ofertę.", calendar: "O 9:30 zarząd.", otherEmails: "Przyszła faktura.", proposedActions: "" },
};

export const response = (text: string, stop: string = "end_turn"): ModelResponse => ({
  model: "claude-sonnet-5-5",
  stop_reason: stop,
  content: [{ type: "text", text }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

