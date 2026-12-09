import type { Metadata } from "next";

export const metadata: Metadata = { title: "Polityka prywatności · Brief" };

/** Publiczna strona wymagana przez ekran zgody Google OAuth. */
export default function PrivacyPage() {
  return (
    <article className="mt-10 space-y-4 leading-relaxed">
      <h1 className="text-2xl font-semibold">Polityka prywatności i warunki korzystania</h1>
      <p>
        Brief to prywatna aplikacja jednego użytkownika, właściciela domeny certisec.net. Nie jest udostępniana publicznie:
        logowanie jest możliwe tylko z kont Google z zamkniętej listy dozwolonych.
      </p>
      <h2 className="text-xl font-semibold">Jakie dane są przetwarzane</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>Adres e-mail konta Google, wyłącznie do sprawdzenia, czy konto jest na liście dozwolonych.</li>
        <li>
          Po podłączeniu kont: nagłówki i treść wiadomości Gmail (odczyt) oraz wydarzenia Kalendarza Google, w celu
          przygotowania osobistego podsumowania dnia. Aplikacja może tworzyć wersje robocze odpowiedzi i zmieniać wydarzenia
          w kalendarzu tylko po wyraźnym potwierdzeniu przez użytkownika. Aplikacja nigdy nie wysyła e-maili.
        </li>
      </ul>
      <h2 className="text-xl font-semibold">Gdzie trafiają dane</h2>
      <p>
        Dane są przechowywane w Google Cloud (region europe-central2). Tokeny dostępu są szyfrowane kluczem w Cloud KMS.
        Do przygotowania podsumowania fragmenty danych są przekazywane do Anthropic (Claude API), a tekst podsumowania do
        Speechify (synteza mowy). Wiadomości wykluczone przez użytkownika nie są przekazywane żadnej usłudze zewnętrznej.
        Podsumowania i nagrania są automatycznie usuwane po okresie retencji (domyślnie 14 dni).
      </p>
      <p>
        Wykorzystanie danych otrzymanych z interfejsów API Google jest zgodne z{" "}
        <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">
          zasadami dotyczącymi danych użytkownika w usługach interfejsu API Google
        </a>
        , w tym z wymogami ograniczonego użytkowania (Limited Use). Dane nie są sprzedawane, nie służą do reklam i nie są
        używane do trenowania modeli.
      </p>
      <h2 className="text-xl font-semibold">Usunięcie danych</h2>
      <p>
        Dostęp można w każdej chwili cofnąć na stronie myaccount.google.com/permissions. Kontakt w sprawie danych: właściciel
        domeny certisec.net.
      </p>
    </article>
  );
}
