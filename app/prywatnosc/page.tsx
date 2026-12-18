import type { Metadata } from "next";

export const metadata: Metadata = { title: "Polityka prywatności · Daily Brief" };

/** Publiczna strona wymagana przez ekran zgody Google OAuth. Każda zmiana sposobu przechowywania danych trafia tutaj. */
export default function PrivacyPage() {
  return (
    <article className="mt-10 space-y-4 leading-relaxed">
      <h1 className="text-2xl font-semibold">Polityka prywatności i warunki korzystania</h1>
      <p>
        Daily Brief to aplikacja prowadzona przez właściciela domeny certisec.net. Obecnie logowanie jest możliwe tylko z
        kont Google z zamkniętej listy dozwolonych.
      </p>

      <h2 className="text-xl font-semibold">Jakie dane są przetwarzane</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>Adres e-mail konta Google, do zalogowania i sprawdzenia, czy konto jest na liście dozwolonych.</li>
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
        Speech-to-Text. Powiadomienia są dostarczane przez usługę powiadomień przeglądarki. Wiadomości wykluczone przez
        użytkownika nie są przekazywane żadnej usłudze zewnętrznej.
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

      <h2 className="text-xl font-semibold">Usunięcie danych</h2>
      <p>
        W ustawieniach jest przycisk „Usuń wszystkie dane”, który usuwa dane użytkownika z aplikacji. Dostęp do konta
        Google można też w każdej chwili cofnąć na stronie myaccount.google.com/permissions, a dostęp do konta Microsoft na
        stronie account.microsoft.com (Prywatność, Aplikacje i usługi). Odłączenie konta Microsoft w aplikacji usuwa jego
        zaszyfrowany token. Kontakt w sprawie danych:
        właściciel domeny certisec.net.
      </p>
      <p className="text-sm opacity-70">Ostatnia zmiana: 18 grudnia 2026 r. (konta Microsoft)</p>
    </article>
  );
}
