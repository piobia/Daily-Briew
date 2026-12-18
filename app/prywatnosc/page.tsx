import type { Metadata } from "next";
import { ADMIN, ADMIN_LINE } from "@/lib/legal";
import { DAILY_LIMITS } from "@/lib/quota";

export const metadata: Metadata = { title: "Polityka prywatności · Daily Brief" };

/** Publiczna strona wymagana przez ekran zgody Google OAuth. Każda zmiana sposobu przechowywania danych trafia tutaj. */
export default function PrivacyPage() {
  return (
    <article className="mt-10 space-y-4 leading-relaxed">
      <h1 className="text-2xl font-semibold">Polityka prywatności</h1>
      <p>
        Daily Brief to aplikacja, która przygotowuje podsumowanie dnia z poczty i kalendarza. Konto można założyć przez
        formularz rejestracji; działa ono dopiero po akceptacji wniosku przez administratora i potwierdzeniu adresu linkiem
        z maila. Zasady korzystania opisuje <a className="underline" href="/regulamin">regulamin</a>.
      </p>

      <h2 className="text-xl font-semibold">Administrator danych</h2>
      <p>
        Administratorem danych osobowych jest {ADMIN_LINE}. Kontakt we wszystkich sprawach dotyczących danych:{" "}
        <a className="underline" href={`mailto:${ADMIN.email}`}>{ADMIN.email}</a>.
      </p>

      <h2 className="text-xl font-semibold">Dane z formularza rejestracji</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>
          Wniosek o konto zawiera: imię, nazwisko, adres e-mail konta Google, a jeśli zostaną podane, także telefon, nazwę firmy
          i krótki opis, do czego ma służyć aplikacja. Zapisujemy też datę wniosku oraz wersję zaakceptowanej polityki
          prywatności i regulaminu.
        </li>
        <li>Z aplikacji mogą korzystać osoby, które ukończyły 18 lat.</li>
        <li>
          Cel: rozpatrzenie wniosku, kontakt w sprawie konta (mail o akceptacji z linkiem weryfikacyjnym albo o odmowie)
          i prowadzenie konta. Podstawa prawna: podjęcie działań na żądanie osoby przed zawarciem umowy i wykonanie umowy
          o świadczenie usługi (art. 6 ust. 1 lit. b RODO) oraz zgoda wyrażona w formularzu (art. 6 ust. 1 lit. a RODO),
          którą można w każdej chwili cofnąć, usuwając konto.
        </li>
        <li>
          Formularz jest chroniony usługą Cloudflare Turnstile, która sprawdza, czy wniosek wysyła człowiek. Cloudflare
          przetwarza przy tym adres IP i podstawowe informacje o przeglądarce. Aplikacja nie zapisuje adresu IP: do limitu
          prób przechowuje najdłużej przez godzinę tylko jego skrót (hash).
        </li>
        <li>
          Wniosek, którego administrator nie rozpatrzy, jest usuwany automatycznie po 30 dniach. Odrzucony wniosek jest
          usuwany od razu. Po akceptacji dane z wniosku przechodzą do profilu konta i są przechowywane do czasu usunięcia konta.
          Link weryfikacyjny jest ważny 7 dni; przechowywany jest wyłącznie jego skrót.
        </li>
        <li>
          Administrator widzi w panelu użytkowników dane z wniosku lub profilu, stan konta, datę ostatniej aktywności
          i dzienne liczniki zużycia. Nie widzi treści poczty, kalendarza, briefów ani notatek innych osób.
        </li>
      </ul>

      <h2 className="text-xl font-semibold">Jakie dane są przetwarzane podczas korzystania z aplikacji</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>Adres e-mail konta Google, do zalogowania i sprawdzenia, czy konto jest aktywne.</li>
        <li>
          Po podłączeniu skrzynki aplikacja prosi tylko o odczyt poczty Gmail i dostęp do Kalendarza Google. Służą one do
          przygotowania podsumowania dnia i do odpowiedzi asystenta.
        </li>
        <li>
          Można też podłączyć konto Microsoft (Outlook.com, Hotmail, Microsoft 365). Wtedy aplikacja prosi tylko o odczyt
          poczty, dostęp do kalendarza i podstawowe dane profilu (identyfikator i adres konta, potrzebne do rozpoznania
          skrzynki). Logowanie do aplikacji nadal odbywa się wyłącznie przez Google.
        </li>
        <li>
          Dodatkowe uprawnienia są potrzebne tylko do wybranych funkcji i aplikacja prosi o nie dopiero wtedy, gdy
          użytkownik je włączy: tworzenie wersji roboczych odpowiedzi, przenoszenie wiadomości do kosza oraz wysyłanie
          wiadomości. Wysyłane są wyłącznie wiadomości związane z umawianiem spotkań (prośba o termin, przypomnienie,
          odwołanie), zawsze po działaniu użytkownika. Każda inna zmiana w poczcie lub kalendarzu wymaga potwierdzenia.
        </li>
        <li>
          Przy umawianiu spotkań osoba zaproszona widzi tylko wolne terminy, nigdy treści wydarzeń. Aplikacja zapisuje jej
          adres e-mail, wybrany termin i ewentualną agendę.
        </li>
        <li>Notatki i ustawienia wpisane przez użytkownika.</li>
      </ul>

      <h2 className="text-xl font-semibold">Jak długo dane są przechowywane</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>
          Treść wiadomości e-mail nie jest zapisywana na stałe. Aplikacja pobiera ją z Gmaila lub Outlooka w chwili, gdy jest potrzebna.
        </li>
        <li>
          Historia rozmowy z asystentem jest przechowywana 24 godziny. Zawiera polecenia użytkownika i odpowiedzi asystenta,
          ale nie zawiera treści ani fragmentów maili, tylko odnośniki, które pozwalają pobrać wiadomość ponownie.
        </li>
        <li>
          Podsumowania dnia razem z nagraniami audio są usuwane po okresie retencji ustawionym przez użytkownika (domyślnie
          14 dni). Nagranie jest usuwane razem z podsumowaniem. W historii podsumowań zostają temat i nadawca omówionych
          wiadomości.
        </li>
        <li>Notatki są przechowywane do czasu, aż użytkownik je usunie.</li>
        <li>
          Wydarzenia znalezione w mailach (sekcja „Z maili”) są zapisywane jako propozycje: nazwa, termin, miejsce, temat
          i nadawca maila oraz dane kontaktowe drugiej osoby podane w mailu (adres, telefon, firma), bez treści maila. Są usuwane dzień po terminie wydarzenia. Do kalendarza trafiają tylko te, które
          użytkownik doda przyciskiem.
        </li>
        <li>
          Prośby o spotkanie i linki do nich są usuwane automatycznie po końcu okresu, którego dotyczą (zaproszenia na
          spotkania 30 dni po terminie spotkania), albo wcześniej, gdy użytkownik je usunie.
        </li>
        <li>
          Do ochrony przed nadużyciami aplikacja przechowuje liczniki wywołań najdłużej przez godzinę. Zawierają one tylko skrót
          (hash) adresu IP lub linku, a nie sam adres. Dzienniki techniczne nie zawierają pełnych adresów IP; przy wejściu
          z pominięciem domeny aplikacji zapisywane są tylko dwa pierwsze człony adresu.
        </li>
        <li>
          Dzienne liczniki zużycia (liczba briefów, minut nagrań i pytań do asystenta, potrzebne do limitów:{" "}
          {DAILY_LIMITS.briefs} briefy, {DAILY_LIMITS.audioSeconds / 60} minut nagrań, {DAILY_LIMITS.questions} pytań dziennie)
          zawierają same liczby i są usuwane po 30 dniach. Data ostatniej aktywności jest przechowywana razem z profilem.
        </li>
        <li>
          Baza danych ma kopie zapasowe przechowywane 14 dni, potrzebne do odtworzenia danych po awarii. Usunięte dane
          znikają z kopii najpóźniej po tym czasie.
        </li>
      </ul>

      <h2 className="text-xl font-semibold">Gdzie trafiają dane i jak są chronione</h2>
      <p>
        Dane są przechowywane w Google Cloud w regionie europe-central2 (Warszawa). Dane każdego użytkownika są trzymane w
        jego osobnej przestrzeni i aplikacja zawsze ustala użytkownika na podstawie sesji, nie na podstawie danych
        przysłanych z przeglądarki.
      </p>
      <p>
        Tokeny dostępu do skrzynek (Google i Microsoft) są szyfrowane. Microsoft przy każdym odświeżeniu dostępu wydaje
        nowy token; aplikacja zapisuje go, również zaszyfrowany, najwyżej raz na dobę, w miejsce poprzedniego. Każdy użytkownik ma własny klucz szyfrujący, trzymany w osobnej bazie
        danych i zabezpieczony kluczem w Cloud KMS. Na czas przejścia na klucze użytkowników aplikacja przechowuje też
        poprzednią, zaszyfrowaną wersję tokenu, aby w razie problemu można było wrócić do poprzedniego sposobu
        szyfrowania bez ponownego podłączania skrzynek. Zostanie ona usunięta po zakończeniu przejścia.
      </p>
      <p>
        Do przygotowania podsumowania, odpowiedzi asystenta i wyszukiwania wydarzeń w nowych mailach (raz na godzinę w ciągu
        dnia, z pominięciem kont ustawionych na „tylko temat i nadawca”) potrzebne fragmenty danych są przekazywane do
        Anthropic (Claude API). Tekst do odczytania trafia do Speechify (synteza mowy), a nagrania poleceń głosowych do Google Cloud
        Speech-to-Text. Powiadomienia są dostarczane przez usługę powiadomień przeglądarki. Formularz rejestracji chroni
        Cloudflare Turnstile. Maile o akceptacji lub odrzuceniu wniosku są wysyłane przez Gmail ze skrzynki administratora.
        Wiadomości wykluczone przez użytkownika nie są przekazywane żadnej usłudze zewnętrznej. Część tych dostawców
        (Anthropic, Speechify, Cloudflare) może przetwarzać dane poza Europejskim Obszarem Gospodarczym, na podstawie
        standardowych klauzul umownych lub decyzji Komisji Europejskiej o odpowiednim stopniu ochrony.
      </p>
      <p>
        Wykorzystanie danych otrzymanych z interfejsów API Google jest zgodne z{" "}
        <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">
          zasadami dotyczącymi danych użytkownika w usługach interfejsu API Google
        </a>
        , w tym z wymogami ograniczonego użytkowania (Limited Use). Dane z kont Microsoft są pobierane przez Microsoft
        Graph i podlegają tym samym zasadom. Dane nie są sprzedawane, nie służą do reklam i nie są używane do trenowania
        modeli.
      </p>

      <h2 className="text-xl font-semibold">Twoje prawa, pobranie i usunięcie danych</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>
          Masz prawo dostępu do swoich danych, ich sprostowania, usunięcia, ograniczenia przetwarzania, przeniesienia,
          wniesienia sprzeciwu oraz cofnięcia zgody w dowolnym momencie (bez wpływu na wcześniejsze przetwarzanie).
        </li>
        <li>
          W Ustawieniach → Moje dane możesz poprawić dane profilu, pobrać plik ze wszystkimi swoimi danymi oraz usunąć konto.
          Usunięcie konta odłącza skrzynki z cofnięciem dostępu, kasuje wszystkie dane i osobisty klucz szyfrujący; z kopii
          zapasowych dane znikają najpóźniej po 14 dniach.
        </li>
        <li>
          Dostęp aplikacji do konta Google można też w każdej chwili cofnąć na stronie myaccount.google.com/permissions, a do
          konta Microsoft na stronie account.microsoft.com (Prywatność, Aplikacje i usługi). Odłączenie konta Microsoft
          w aplikacji usuwa jego zaszyfrowany token.
        </li>
        <li>
          W sprawach danych napisz na <a className="underline" href={`mailto:${ADMIN.email}`}>{ADMIN.email}</a>. Masz też prawo
          złożyć skargę do Prezesa Urzędu Ochrony Danych Osobowych (ul. Stawki 2, 00-193 Warszawa).
        </li>
      </ul>
      <p className="text-sm opacity-70">Ostatnia zmiana: 18 grudnia 2026 r. (wersja 2026-12-18)</p>
    </article>
  );
}
