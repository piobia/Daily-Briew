import type { Metadata } from "next";
import { ADMIN } from "@/lib/legal";
import { DAILY_LIMITS } from "@/lib/quota";

export const metadata: Metadata = { title: "Regulamin · Daily Brief" };

/** Krótki regulamin usługi (wersja 2026-12-18). Zmiana treści = nowa wersja TERMS_VERSION w lib/registration. */
export default function TermsPage() {
  return (
    <article className="mt-10 space-y-4 leading-relaxed">
      <h1 className="text-2xl font-semibold">Regulamin Daily Brief</h1>
      <ol className="list-decimal space-y-2 pl-6">
        <li>
          Daily Brief to bezpłatna aplikacja, która przygotowuje podsumowanie dnia z poczty i kalendarza użytkownika, czyta je
          na głos i odpowiada na pytania. Usługę prowadzi {ADMIN.name} (kontakt: {ADMIN.email}).
        </li>
        <li>
          Konto zakłada się przez formularz rejestracji. Administrator może wniosek zaakceptować albo odrzucić bez podania
          przyczyny. Konto działa po akceptacji i potwierdzeniu adresu linkiem z maila, logowaniem przez Google tym samym adresem.
        </li>
        <li>
          Liczba kont jest ograniczona. Każde konto ma dzienne limity: {DAILY_LIMITS.briefs} briefy,{" "}
          {DAILY_LIMITS.audioSeconds / 60} minut nagrań i {DAILY_LIMITS.questions} pytań do asystenta. Limity mogą się zmienić.
        </li>
        <li>
          Użytkownik korzysta z aplikacji zgodnie z prawem, nie próbuje obchodzić zabezpieczeń ani limitów i nie udostępnia
          konta innym osobom. Podsumowania i odpowiedzi przygotowuje model AI: mogą zawierać błędy, więc ważne informacje
          warto sprawdzić w źródłowym mailu lub kalendarzu. Każda zmiana w poczcie lub kalendarzu wymaga potwierdzenia
          przez użytkownika.
        </li>
        <li>
          Administrator może zablokować konto, które narusza regulamin albo generuje nadmierne koszty, a także zakończyć
          świadczenie usługi, informując o tym z wyprzedzeniem. Usługa jest udostępniana „tak jak jest”, bez gwarancji
          ciągłej dostępności.
        </li>
        <li>
          Użytkownik może w każdej chwili pobrać swoje dane i usunąć konto (Ustawienia → Moje dane). Zasady przetwarzania
          danych opisuje <a className="underline" href="/prywatnosc">polityka prywatności</a>.
        </li>
        <li>Uwagi i reklamacje: {ADMIN.email}. Odpowiadamy w ciągu 14 dni.</li>
      </ol>
      <p className="text-sm opacity-70">Wersja z 18 grudnia 2026 r.</p>
    </article>
  );
}
