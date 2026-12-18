import type { Metadata } from "next";
import { ADMIN, ADMIN_LINE } from "@/lib/legal";
import { DAILY_LIMITS } from "@/lib/quota";

export const metadata: Metadata = { title: "Regulamin · Daily Brief" };

const H = ({ children }: { children: React.ReactNode }) => <h2 className="pt-2 text-xl font-semibold">{children}</h2>;

/**
 * Regulamin świadczenia usługi drogą elektroniczną (ustawa o świadczeniu usług drogą elektroniczną, prawa
 * konsumenta). Zmiana treści = nowa wersja TERMS_VERSION w lib/registration (osoby akceptują ją ponownie).
 */
export default function TermsPage() {
  return (
    <article className="mt-10 space-y-4 leading-relaxed">
      <h1 className="text-2xl font-semibold">Regulamin Daily Brief</h1>

      <H>§ 1. Usługodawca</H>
      <p>
        Usługę Daily Brief świadczy {ADMIN_LINE} (dalej: Usługodawca). Kontakt we wszystkich sprawach:{" "}
        <a className="underline" href={`mailto:${ADMIN.email}`}>{ADMIN.email}</a>.
      </p>

      <H>§ 2. Usługa</H>
      <ol className="list-decimal space-y-2 pl-6">
        <li>
          Daily Brief to bezpłatna aplikacja internetowa, która na podstawie poczty i kalendarza podłączonych przez
          użytkownika przygotowuje podsumowanie dnia, czyta je na głos, odpowiada na pytania i pomaga umawiać spotkania.
        </li>
        <li>
          Każde konto ma dzienne limity: {DAILY_LIMITS.briefs} briefy, {DAILY_LIMITS.audioSeconds / 60} minut nagrań i{" "}
          {DAILY_LIMITS.questions} pytań do asystenta. Liczba kont jest ograniczona.
        </li>
        <li>
          Podsumowania i odpowiedzi przygotowuje model sztucznej inteligencji. Mogą zawierać błędy lub pominięcia, dlatego
          ważne informacje należy sprawdzić w źródłowym mailu lub kalendarzu. Każda zmiana w poczcie lub kalendarzu wymaga
          potwierdzenia przez użytkownika.
        </li>
        <li>
          Do działania usługa korzysta z usług zewnętrznych: Google (logowanie, Gmail, Kalendarz Google, Google Cloud),
          Microsoft (Outlook, jeśli użytkownik go podłączy), Anthropic (model AI), Speechify (czytanie na głos) i Cloudflare
          (ochrona formularza). Zasady przekazywania im danych opisuje{" "}
          <a className="underline" href="/prywatnosc">polityka prywatności</a>.
        </li>
      </ol>

      <H>§ 3. Wymagania techniczne</H>
      <ol className="list-decimal space-y-2 pl-6">
        <li>
          Urządzenie z dostępem do internetu i aktualną przeglądarką (Chrome, Edge, Safari lub Firefox) z włączoną obsługą
          JavaScript i plików cookie. Aplikacja używa wyłącznie niezbędnego pliku cookie sesji.
        </li>
        <li>Konto Google (do logowania) i adres e-mail, na który przyjdzie link aktywacyjny.</li>
        <li>
          Do logowania kluczem dostępu (passkey): urządzenie z odciskiem palca, rozpoznawaniem twarzy lub PIN-em. Do
          odsłuchu: głośnik lub słuchawki; do poleceń głosowych: mikrofon.
        </li>
        <li>
          Korzystanie z internetu wiąże się z typowymi zagrożeniami (np. złośliwe oprogramowanie, przejęcie konta przez
          wyłudzenie danych). Należy chronić dostęp do swojego konta Google i urządzenia oraz nie otwierać linków
          aktywacyjnych z nieoczekiwanych wiadomości.
        </li>
      </ol>

      <H>§ 4. Konto</H>
      <ol className="list-decimal space-y-2 pl-6">
        <li>Z usługi mogą korzystać osoby, które ukończyły 16 lat.</li>
        <li>
          Konto zakłada się przez formularz rejestracji, podając prawdziwe dane. Usługodawca może wniosek zaakceptować albo
          odrzucić. Umowa o świadczenie usługi zostaje zawarta z chwilą aktywacji konta (kliknięcia linku z maila
          o akceptacji i zalogowania się kontem Google o adresie podanym we wniosku).
        </li>
        <li>Konto jest osobiste: nie wolno go udostępniać innym osobom.</li>
        <li>
          Użytkownik może w każdej chwili, bez podawania przyczyny i bez kosztów, rozwiązać umowę, usuwając konto
          (Ustawienia → Moje dane). Tam też może pobrać wszystkie swoje dane.
        </li>
      </ol>

      <H>§ 5. Zasady korzystania</H>
      <ol className="list-decimal space-y-2 pl-6">
        <li>
          Zabronione jest dostarczanie treści o charakterze bezprawnym, w tym naruszających prawa innych osób, oraz
          wykorzystywanie usługi do wysyłania niezamówionych wiadomości.
        </li>
        <li>Zabronione są próby obchodzenia zabezpieczeń i limitów oraz działania zakłócające pracę usługi.</li>
        <li>
          Usługodawca może zablokować konto, które narusza regulamin. W przypadku rażącego naruszenia może rozwiązać umowę
          ze skutkiem natychmiastowym, w pozostałych przypadkach z zachowaniem 14-dniowego terminu, informując o tym
          mailowo. Usługodawca może też zakończyć świadczenie usługi w całości, uprzedzając użytkowników mailowo co najmniej
          14 dni wcześniej.
        </li>
      </ol>

      <H>§ 6. Reklamacje</H>
      <ol className="list-decimal space-y-2 pl-6">
        <li>
          Reklamacje dotyczące działania usługi można zgłaszać na adres {ADMIN.email}, opisując problem i podając adres
          e-mail konta.
        </li>
        <li>Usługodawca odpowiada na reklamację w ciągu 14 dni od jej otrzymania, na adres e-mail, z którego przyszła.</li>
      </ol>

      <H>§ 7. Odpowiedzialność</H>
      <p>
        Usługa jest bezpłatna i rozwijana na bieżąco, dlatego mogą zdarzać się przerwy w jej działaniu, w szczególności
        z powodu prac technicznych lub awarii usług zewnętrznych. Usługodawca dokłada starań, by przerwy były jak
        najkrótsze. Ograniczenia odpowiedzialności Usługodawcy obowiązują tylko w zakresie, w jakim pozwalają na to
        przepisy prawa; nie ograniczają one praw konsumenta wynikających z przepisów bezwzględnie obowiązujących.
      </p>

      <H>§ 8. Zmiany regulaminu</H>
      <p>
        Usługodawca może zmienić regulamin z ważnych przyczyn (zmiana przepisów, zakresu usługi lub usług zewnętrznych).
        O zmianie informuje mailowo i w aplikacji co najmniej 14 dni przed jej wejściem w życie. Kto nie akceptuje zmian,
        może przed tym terminem usunąć konto.
      </p>

      <H>§ 9. Postanowienia końcowe</H>
      <ol className="list-decimal space-y-2 pl-6">
        <li>
          Regulamin podlega prawu polskiemu. Wybór prawa nie pozbawia konsumenta ochrony, jaką dają mu bezwzględnie
          obowiązujące przepisy państwa jego zwykłego pobytu.
        </li>
        <li>
          Konsument może skorzystać z pozasądowych sposobów rozpatrywania sporów, m.in. pomocy miejskiego lub powiatowego
          rzecznika konsumentów albo stałego polubownego sądu konsumenckiego przy wojewódzkim inspektoracie Inspekcji
          Handlowej. Informacje są na stronie uokik.gov.pl.
        </li>
        <li>Regulamin jest dostępny bezpłatnie pod adresem /regulamin; można go zapisać lub wydrukować.</li>
      </ol>
      <p className="text-sm opacity-70">Wersja z 18 grudnia 2026 r.</p>
    </article>
  );
}
