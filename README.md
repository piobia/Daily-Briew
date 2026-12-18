# Brief

Prywatna aplikacja PWA, która o ustawionych godzinach robi brief z dwóch kont Gmail i ich kalendarzy, czyta go głosem i pozwala głosowo zarządzać kalendarzem. Jeden użytkownik, interfejs po polsku, Google Cloud w regionie europe-central2 (Warszawa).

Architektura i plan etapów: [dokument projektu](https://claude.ai/artifact/FHCJU1fmUyeeekUSviUMww).

**Stan: etap 6 z 7.** Etap 1: szkielet, logowanie Google z allowlistą + passkey, PWA, infrastruktura w Terraformie, CI/CD. Etap 2: podłączanie kont Google z danymi (Gmail, Kalendarz), szyfrowanie tokenów w Cloud KMS, filtry VIP i wykluczeń, podgląd danych. Etap 3: brief pisany przez Claude (cztery sekcje, skrypt mówiony), brief awaryjny bez modelu, historia z retencją, „Brief teraz” przez Cloud Tasks. Etap 4: godziny briefów (pełny, sam kalendarz, tylko nowe maile), uruchamianie co 5 minut przez Cloud Scheduler, powiadomienia Web Push. Etap 5: brief czytany głosem (Speechify, polski głos, nagrania w Cloud Storage, odtwarzacz z podziałem na części i sterowaniem z ekranu blokady; bez klucza czyta głos telefonu) oraz logowanie samym odciskiem palca lub PIN-em na urządzeniu z passkeyem. Etap 6: komendy i rozmowa głosem (Claude proponuje zmiany w kalendarzu i wersje robocze odpowiedzi, zapis dopiero po potwierdzeniu; odpowiedzi czyta lektor briefu) oraz przegląd skrzynki głosem z przenoszeniem maili do kosza. Wersja angielska briefu: przycisk „Przetłumacz na angielski” (tekst i nagranie angielskim głosem), potem przełącznik PL/EN; angielski głos wybierasz w „Głos lektora”.

---

## Spis treści

1. [Co jest w repozytorium](#co-jest-w-repozytorium)
2. [Narzędzia na laptopie (Windows)](#narzędzia-na-laptopie-windows)
3. [Wdrożenie krok po kroku](#wdrożenie-krok-po-kroku)
4. [Praca lokalna](#praca-lokalna)
5. [Jak sprawdzić etap 1](#jak-sprawdzić-etap-1)
6. [Jak sprawdzić etap 2](#jak-sprawdzić-etap-2)
7. [Jak sprawdzić etap 3](#jak-sprawdzić-etap-3)
8. [Jak sprawdzić etap 4](#jak-sprawdzić-etap-4)
9. [Jak sprawdzić etap 5](#jak-sprawdzić-etap-5)
10. [Jak sprawdzić etap 6](#jak-sprawdzić-etap-6)
11. [Etap 7: zabezpieczenia i lista kontrolna](#etap-7-zabezpieczenia-i-lista-kontrolna)
12. [Przypomnienia: maile bez odpowiedzi, notatka przed spotkaniem, brief tygodniowy](#przypomnienia-maile-bez-odpowiedzi-notatka-przed-spotkaniem-brief-tygodniowy)
13. [Kopie zapasowe i odtworzenie](#kopie-zapasowe-i-odtworzenie)
14. [Środowisko testowe](#środowisko-testowe)
15. [Wielu użytkowników: dane każdego osobno](#wielu-użytkowników-dane-każdego-osobno-etap-2a)
16. [Klucze użytkowników](#klucze-użytkowników-etap-2b)
17. [Konta Microsoft / Outlook (etap 4)](#konta-microsoft--outlook-etap-4)
18. [Rozwiązywanie problemów](#rozwiązywanie-problemów)

## Co jest w repozytorium

| Katalog | Zawartość |
| --- | --- |
| `app/` | Next.js (App Router): strony i endpointy `/api/*` |
| `lib/` | Sesja, logowanie Google, passkey, CSRF, nagłówki, logger, magazyny danych, konta Google (`accounts/`), szyfrowanie (`crypto/`), klienci Gmaila i Kalendarza (`google/`), filtry i analiza kalendarza (`data/`), brief: prompt, Claude, schemat, skrypt mówiony (`brief/`), Cloud Tasks (`tasks.ts`) |
| `components/` | Komponenty interfejsu |
| `proxy.ts` | Nagłówki bezpieczeństwa, CSP z nonce, przekierowanie na logowanie |
| `infra/` | Terraform: cała infrastruktura GCP |
| `scripts/` | `npm run bootstrap`, `secrets:set`, `passkeys:reset`, `icons` |
| `tests/` | Vitest: testy jednostkowe i integracyjne (emulator Firestore) |
| `.github/workflows/ci.yml` | Testy przy każdym PR, wdrożenie po merge do `main` |

## Narzędzia na laptopie (Windows)

Wszystko działa w zwykłym PowerShellu, bez WSL.

| Narzędzie | Po co | Instalacja |
| --- | --- | --- |
| Node.js 22 LTS | Aplikacja, testy, skrypty | `winget install OpenJS.NodeJS.LTS` |
| Git | Repozytorium | `winget install Git.Git` |
| Google Cloud CLI | Bootstrap projektu, sekrety | `winget install Google.CloudSDK` |
| Terraform ≥ 1.9 | Infrastruktura | `winget install Hashicorp.Terraform` |
| Java 21 | Tylko emulator Firestore (praca lokalna) | `winget install EclipseAdoptium.Temurin.21.JDK` |

Po instalacji otwórz nowe okno PowerShella i zaloguj się do Google Cloud:

```powershell
gcloud auth login
gcloud auth application-default login
```

## Wdrożenie krok po kroku

Kroki 1–8 robisz raz. Potem każde scalenie pull requesta do `main` wdraża się samo.

### Krok 1. Repozytorium i zależności

```powershell
git clone https://github.com/piobia/Daily-Briew.git
cd Daily-Briew
npm ci
```

### Krok 2. Projekt GCP (bootstrap)

Wybierz identyfikator projektu (6–30 znaków, małe litery, cyfry, myślniki, globalnie unikalny), np. `daily-briew-4821`.

```powershell
npm run bootstrap -- --project daily-briew-4821
```

Skrypt tworzy projekt, podpina konto rozliczeniowe (pokaże listę do wyboru), włącza podstawowe API, tworzy bucket na stan Terraformu i pliki `infra/backend.hcl` oraz `infra/terraform.tfvars`. Podpięte rozliczenia oznaczają też plan Blaze w Firebase, potrzebny do Cloud Run.

### Krok 3. Ekran zgody OAuth

W [konsoli Google Cloud](https://console.cloud.google.com/auth/overview) wybierz nowy projekt i otwórz **Google Auth Platform**.

1. **Branding**: nazwa aplikacji „Brief”, adres pomocy (Twój e-mail), domena autoryzowana `certisec.net`, adres kontaktowy dewelopera.
2. **Audience**: typ użytkownika **External**. Internal odpada, bo jedno konto to gmail.com.
3. Kliknij **Publish app**, żeby status zmienił się z „Testing” na **In production**. Nie zostawiaj „Testing”: w tym trybie autoryzacje wygasają po 7 dniach.
4. Weryfikacja przez Google nie jest potrzebna (użytek osobisty, mniej niż 100 użytkowników). Przy podłączaniu każdego konta danych (etap 2) jednorazowo pojawi się ekran „Google nie zweryfikował tej aplikacji”: wybierz **Zaawansowane → Przejdź do Brief (niebezpieczne)**. Samo logowanie (scope `openid email`) zwykle tego ekranu nie pokazuje.

### Krok 4. Klient OAuth

W **Google Auth Platform → Clients → Create client**:

- Typ aplikacji: **Web application**, nazwa „Brief”.
- **Authorized redirect URIs**:
  - `https://dailybriew.certisec.net/api/auth/callback`
  - `http://localhost:3000/api/auth/callback` (praca lokalna)
- Pole „Authorized JavaScript origins” zostaw puste.

Skopiuj **Client ID** do `infra/terraform.tfvars` (`google_oauth_client_id`). **Client secret** zapiszesz w kroku 7, nie wklejaj go do żadnego pliku.

### Krok 5. Zaufanie w Google Workspace (certisec)

Jako superadministrator w [konsoli administratora](https://admin.google.com): **Security → Access and data control → API controls → Manage Third-Party App Access → Add app → OAuth App Name Or Client ID**. Wklej Client ID z kroku 4, wybierz aplikację, zaznacz **Trusted**. Bez tego polityka domeny może zablokować dostęp do Gmaila konta firmowego (etap 2).

### Krok 6. Terraform

Sprawdź `infra/terraform.tfvars` (projekt, domena, adresy, repozytorium, Client ID), a potem:

```powershell
cd infra
terraform init "-backend-config=backend.hcl"
terraform apply
```

Terraform pokaże plan (kilkadziesiąt zasobów) i zapyta o potwierdzenie. Pierwsze uruchomienie trwa kilka minut. Jeśli zakończy się błędem typu „API has not been used in project” albo „service account does not exist”, odczekaj minutę i uruchom `terraform apply` ponownie: świeżo włączone API potrzebują chwili.

Terraform tworzy: konta serwisowe i uprawnienia, Firestore z politykami TTL, bucket audio, klucz KMS, puste sekrety, Artifact Registry, usługę Cloud Run (na razie z obrazem startowym Google), kolejkę Cloud Tasks, job Cloud Schedulera, Workload Identity Federation dla GitHuba i stronę Firebase Hosting z Twoją subdomeną.

### Krok 7. Sekrety

```powershell
cd ..
npm run secrets:set
```

Skrypt pyta po kolei o wartości (nie widać ich na ekranie, Enter pomija). Na etap 1 wystarczy `google-oauth-client-secret`. Klucze Anthropic i Speechify możesz wpisać już teraz albo przy etapach 3 i 5.

### Krok 8. Zmienne w GitHubie

```powershell
cd infra
terraform output github_variables
```

W GitHubie: **repozytorium → Settings → Secrets and variables → Actions → zakładka Variables → New repository variable**. Dodaj pięć zmiennych z wyniku: `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`, `GCP_DEPLOYER_SA`, `FIREBASE_SITE`. To nie są sekrety: GitHub loguje się do GCP przez Workload Identity Federation, bez kluczy JSON, i tylko z gałęzi `main`.

### Krok 9. Pierwsze wdrożenie

Scal pull request etapu 1 do `main`. W zakładce **Actions** zobaczysz job `test`, a po nim `deploy` (obraz Dockera, Cloud Run, Firebase Hosting). Trwa to około 5 minut.

### Krok 10. Subdomena (DNS)

```powershell
terraform output dns_records
```

Dodaj pokazane rekordy (zwykle TXT do weryfikacji oraz A albo CNAME dla `dailybriew`) u dostawcy DNS domeny `certisec.net` (obecnie Squarespace Domains: **Domains → certisec.net → DNS → Custom records**). Jeśli wynik jest pusty, odczekaj kilka minut i powtórz polecenie albo sprawdź **konsolę Firebase → Hosting → strona `…-brief` → Custom domains**, gdzie są te same rekordy i stan certyfikatu. Certyfikat SSL wystawia się sam, zwykle w ciągu kilku godzin. Domena i certyfikat są bezpłatne.

### Krok 11. Instalacja na Androidzie

1. Otwórz `https://dailybriew.certisec.net` w Chrome i zaloguj się.
2. Menu (⋮) → **Zainstaluj aplikację** (albo „Dodaj do ekranu głównego”).
3. Przytrzymaj ikonę Brief na ekranie głównym: pojawią się skróty „Brief teraz” i „Mów” (zadziałają od etapów 3 i 6).

Powiadomienia włączysz w etapie 4.

## Praca lokalna

```powershell
copy .env.example .env.local     # uzupełnij GOOGLE_CLIENT_ID i GOOGLE_CLIENT_SECRET
npm run emulator                 # okno 1: emulator Firestore (wymaga Javy)
npm run dev                      # okno 2: http://localhost:3000
```

Bez `TASKS_QUEUE` „Brief teraz” generuje brief w samym żądaniu (lokalnie tak jest zawsze). Bez `ANTHROPIC_API_KEY` powstaje brief awaryjny, złożony przez kod bez Claude.

Bez Javy ustaw w `.env.local` `STORE=memory`: dane (sesje, passkeye, konta) znikną po restarcie serwera, ale logowanie działa. Passkeye działają na `localhost`.

Podłączanie kont lokalnie szyfruje tokeny kluczem z `LOCAL_KMS_KEY` zamiast Cloud KMS (ta zmienna działa tylko dla adresu `localhost`). Klucz wygenerujesz poleceniem `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

| Polecenie | Co robi |
| --- | --- |
| `npm test` | Testy jednostkowe |
| `npm run test:emulator` | Testy integracyjne z emulatorem Firestore |
| `npm run lint`, `npm run typecheck` | ESLint, TypeScript |
| `npm run build` | Build produkcyjny |

## Jak sprawdzić etap 1

Po wdrożeniu i podpięciu DNS:

1. **Logowanie z allowlisty.** Otwórz `https://dailybriew.certisec.net`, wybierz `pbiadun@gmail.com`. Przy pierwszym logowaniu utwórz passkey (odcisk palca albo PIN). Widzisz ekran główny z adresem w nagłówku.
2. **Konto spoza allowlisty.** Wyloguj się, zaloguj dowolnym innym kontem Google. Oczekiwany wynik: strona „Brak dostępu” z kodem 403 (w DevTools → Network).
3. **Drugie konto z allowlisty.** Zaloguj się `biuro@certisec.net`: przechodzi do passkeya (ten sam passkey, bo aplikacja ma jednego właściciela).
4. **Drugie urządzenie.** Na laptopie zaloguj się Google, użyj passkeya z telefonu (kod QR) albo, jeśli Chrome zsynchronizował passkey przez Menedżer haseł Google, z laptopa. Na ekranie głównym możesz dodać passkey tego urządzenia.
5. **Wygasanie sesji.** Po godzinie bez aktywności odświeżenie strony przenosi na logowanie.
6. **/api/tick.** W PowerShellu: `curl.exe -X POST https://dailybriew.certisec.net/api/tick -i` → `401`. W konsoli GCP **Logging → Logs Explorer** wpisz `jsonPayload.message="tick.ok"`: co 5 minut pojawia się wpis od Cloud Schedulera.
7. **Nagłówki.** DevTools → Network → dokument strony → Response Headers: `content-security-policy` z `nonce-…` i `frame-ancestors 'none'`, `strict-transport-security`, `x-robots-tag: noindex`. `https://dailybriew.certisec.net/robots.txt` pokazuje `Disallow: /`.
8. **Instalacja PWA** na Androidzie i skróty na ikonie (krok 11).

## Jak sprawdzić etap 2

Przed pierwszym podłączeniem konta firmowego wykonaj **krok 5** (zaufanie dla klienta OAuth w konsoli administratora Workspace), jeśli jeszcze go nie robiłeś.

1. **Podłączenie konta prywatnego.** Ekran główny → **Konta i filtry** → **Podłącz konto Google** → wybierz `pbiadun@gmail.com`. Na ekranie „Google nie zweryfikował tej aplikacji” wybierz **Zaawansowane → Przejdź do Brief**. Zaznacz wszystkie uprawnienia. Wracasz na stronę kont z komunikatem „Konto podłączone”.
2. **Podłączenie konta firmowego.** To samo dla `biuro@certisec.net`. Każde konto ma własny kolor i nazwę („Prywatne”, „Firma”), które możesz zmienić.
3. **Kalendarze i etykiety.** Przy każdym koncie zaznacz kalendarze do briefu (domyślnie główny i własne). „Zmień” przy etykietach pokazuje Twoje etykiety Gmaila: zaznaczone dochodzą do skrzynki odbiorczej.
4. **Podgląd.** Ekran główny → **Podgląd danych**: maile z ostatnich 24 godzin z obu kont (bez Promocji, Społeczności i Aktualizacji) i wydarzenia od dziś do jutra 12:00. Kolorowe kropki pokazują konto, „ważny” oznacza VIP albo etykietę Ważne od Gmaila, czerwona ramka oznacza konflikt.
5. **Wykluczenia.** Na stronie kont dopisz domenę nadawcy jednego z maili z podglądu do „Wykluczone → Domeny” i zapisz. Po odświeżeniu podglądu tego maila nie ma, a licznik „wykluczono” rośnie.
6. **Tylko metadane.** Zaznacz tę opcję przy koncie: w podglądzie znikają fragmenty treści maili z tego konta, zostają nadawca i temat.
7. **Odłączenie.** **Odłącz konto** przy jednym z kont. Na [myaccount.google.com/permissions](https://myaccount.google.com/permissions) tego konta aplikacji Brief już nie ma. Podłącz konto ponownie (punkt 1 albo 2).
8. **Tokeny są zaszyfrowane.** W konsoli GCP **Firestore → Data → accounts → dokument konta**: pole `token` zawiera tylko szyfrogram (`ciphertext`, `wrappedDek`, `keyVersion` wskazujące klucz `oauth-tokens`), żadnego tokenu jawnym tekstem.
9. **Logi bez danych.** W **Logging → Logs Explorer** wpisz `jsonPayload.message:"account"` albo `"preview.ok"`: wpisy zawierają tylko nazwę zdarzenia i liczby, bez adresów i tematów.

## Jak sprawdzić etap 3

Po scaleniu PR (wdrożenie trwa kilka minut) zrób raz:

1. **Terraform.** W PowerShellu, w folderze `infra`: `terraform apply`. Dodaje do aplikacji klucz Claude i nazwę kolejki, a przy okazji ponawia utworzenie kolejki Cloud Tasks i Schedulera. Jeśli kolejka nadal kończy się błędem 403, brief i tak działa: generuje się wtedy w samym żądaniu (patrz tabela problemów).
2. **Klucz Claude.** W folderze głównym repozytorium: `npm run secrets:set -- anthropic-api-key` i wklej klucz z [console.anthropic.com](https://console.anthropic.com) (Settings → API keys). Skrypt sam odświeża usługę, żeby wczytała nowy sekret.

Sprawdzenie:

1. **Brief teraz.** Ekran główny → **Brief teraz**. Po 20–60 sekundach otwiera się brief z czterema sekcjami: Do załatwienia, Kalendarz, Pozostałe maile, Proponowane działania. Na górze jedno zdanie o najważniejszej sprawie dnia.
2. **Kalendarz z danych.** Godziny i konflikty w sekcji Kalendarz zgadzają się z podglądem danych z etapu 2 (liczy je aplikacja, nie model). Uwagi modelu są pod wydarzeniami.
3. **Skrypt mówiony.** **Pokaż skrypt mówiony**: pełne zdania, godziny słowami („o dziewiątej trzydzieści”), bez adresów e-mail i linków. Audio z tego skryptu powstanie w etapie 5.
4. **Wykluczenia.** Wykluczony nadawca z etapu 2 nie pojawia się nigdzie w briefie.
5. **Historia.** Kliknij **Brief teraz** drugi raz (po minucie), potem **Historia**: widać oba briefy, najnowszy na górze. Retencję (domyślnie 14 dni) zmienisz w **Konta i filtry → Brief**.
6. **Model i koszt.** Pod briefem widać model i liczbę tokenów. Sonnet 5.5 kosztuje 2 USD za milion tokenów wejścia i 10 USD za milion wyjścia, więc typowy brief (ok. 10 tys. wejścia i 2 tys. wyjścia) to około 4 centów. Haiku 5.5 jest ok. 20 razy tańszy.
7. **Brief awaryjny.** Gdy Claude jest niedostępny albo klucz nie jest ustawiony, brief i tak powstaje, z żółtą informacją „Brief awaryjny”: ważne maile jako sprawy, reszta jako lista tematów, kalendarz bez zmian.
8. **Przegląd maili.** Najpierw raz: **Ustawienia → Konta i filtry**, przy każdym koncie widać „Brakuje uprawnień: przenoszenie maili do kosza”. Kliknij **Podłącz ponownie** i zaznacz wszystkie pola. Potem dotknij mikrofonu i powiedz `przejrzyjmy maile`. Asystent mówi, od kogo jest najnowszy mail i o czym, i pyta „Zostawić czy usunąć?”. Na „zostaw” od razu czyta następny. Na „usuń” pyta „Do kosza…? Potwierdzasz?”; po „tak” mail trafia do kosza Gmaila (do przywrócenia przez 30 dni), a asystent przechodzi do następnego. Maile wykluczone są pomijane.
9. **Logi bez danych.** W **Logging → Logs Explorer** wpisz `jsonPayload.message:"brief"`: wpisy mają tylko identyfikatory przebiegu, liczby i powód, bez tematów, adresów i treści.

## Jak sprawdzić etap 4

Po scaleniu PR (wdrożenie trwa kilka minut) zrób raz, w PowerShellu:

1. **Pobierz zmiany.** W folderze repozytorium: `git checkout main`, potem `git pull origin main`, potem `npm install`.
2. **Terraform.** W folderze `infra`: `terraform apply` (potwierdź małym `yes`). Dodaje do aplikacji klucze powiadomień i ponawia utworzenie kolejki i Schedulera.
3. **Klucze powiadomień.** W folderze głównym: `npm run vapid:init`. Skrypt sam generuje klucze, zapisuje je w Secret Managerze i odświeża usługę. Nic nie wpisujesz.

Sprawdzenie (na telefonie, w zainstalowanej aplikacji):

1. **Powiadomienia.** Ustawienia → **Powiadomienia** → **Włącz na tym urządzeniu** → zezwól. Potem **Wyślij testowe**: po kilku sekundach przychodzi „Powiadomienia działają.”.
2. **Godzina briefu.** **Dodaj godzinę**: ustaw godzinę za 15 minut, dzisiejszy dzień tygodnia, typ **Pełny**, zapisz.
3. **Brief o czasie.** Kilka minut przed tą godziną przychodzi powiadomienie „Brief GG:MM gotowy” z liczbą spraw i wydarzeń (bez tematów i nadawców). **Pokaż** otwiera brief, **Historia** pokazuje go z nazwą slotu.
4. **Typy.** Typ **Sam kalendarz** nie czyta maili, **Tylko nowe maile** bierze maile od poprzedniego briefu.
5. **Bez powtórek.** Jeden slot daje jeden brief dziennie, nawet gdy Scheduler wywoła aplikację kilka razy.
6. **Logi bez danych.** W **Logs Explorer** wpisz `jsonPayload.message:"push"` albo `"tick"`: tylko liczby i identyfikatory.

**Uwaga:** godziny briefów działają tylko wtedy, gdy istnieje Cloud Scheduler (to on co 5 minut woła aplikację). Dopóki `terraform apply` kończy się dla niego błędem 403, działają powiadomienia testowe i „Brief teraz”, ale briefy o godzinach nie przyjdą.

## Jak sprawdzić etap 5

Po scaleniu PR (wdrożenie trwa kilka minut) zrób raz, w PowerShellu:

1. **Pobierz zmiany.** W folderze repozytorium: `git checkout main`, potem `git pull origin main`, potem `npm install`.
2. **Terraform.** W folderze `infra`: `terraform apply` (potwierdź małym `yes`). Dodaje do aplikacji klucz Speechify i nazwę bucketu nagrań. Błędy 403 dla kolejki i Schedulera mogą się powtórzyć.
3. **Klucz Speechify.** W folderze głównym: `npm run secrets:set -- speechify-api-key` i wklej klucz z panelu Speechify API. Skrypt sam odświeża usługę.

Sprawdzenie:

1. **Logowanie odciskiem.** Wyloguj się. Na ekranie logowania kliknij **To urządzenie ma już passkey Brief? Odblokuj…** i przyłóż palec (albo wpisz PIN). Od tej chwili to urządzenie pokazuje duży przycisk **Odblokuj odciskiem palca lub PIN-em**, bez Google. Na nowym urządzeniu nadal: **Zaloguj się przez Google**, potem passkey.
2. **Głos.** **Konta i filtry → Głos briefu**: wybierz głos z listy polskich głosów i kliknij **Odsłuchaj próbkę**.
3. **Brief z nagraniem.** **Brief teraz**. Po tekście pojawia się „Przygotowuję nagranie briefu…”, a po kilkunastu sekundach odtwarzacz: **Odtwórz**, przejście do poprzedniej i następnej części, prędkość 1×/1,25×/1,5×. Na zablokowanym telefonie sterujesz z ekranu blokady.
4. **Powiadomienie.** Przycisk **Odtwórz** w powiadomieniu otwiera brief i włącza nagranie (jeśli telefon zablokuje autostart, wystarczy dotknąć **Odtwórz**).
5. **Bez Speechify.** Gdy nagranie się nie uda albo klucz nie jest ustawiony, jest przycisk **Czytaj głosem telefonu** i **Nagraj ponownie**.
6. **Logi bez danych.** W **Logs Explorer** wpisz `jsonPayload.message:"audio"`: tylko identyfikator briefu, liczba części i znaków.

Do Speechify trafia wyłącznie skrypt mówiony briefu (bez wykluczonych maili, adresów e-mail i linków). Klucz Speechify zostaje na serwerze. Nagrania są w prywatnym buckecie i znikają po 30 dniach.

## Jak sprawdzić etap 6

Ten etap nie wymaga Terraformu ani nowych kluczy (Speech-to-Text jest już włączony). Po scaleniu PR poczekaj kilka minut na wdrożenie.

Sprawdzenie (najlepiej na telefonie):

1. **Polecenie tekstem.** Na ekranie głównym, w karcie **Asystent** na górze, w polu „lub wpisz polecenie” wpisz: `dodaj jutro o 15 dentystę na godzinę` i kliknij **Wyślij**. Pojawia się karta „Dodać „Dentysta”: …” z przyciskami **Tak** i **Nie**. W kalendarzu jeszcze nic nie ma.
2. **Potwierdzenie.** Kliknij **Tak**. Karta pokazuje „✓ Dodano do kalendarza.”. Sprawdź w Kalendarzu Google: wydarzenie jest, bez gości. Przy dwóch kontach asystent najpierw zapyta, do którego dodać.
3. **Rozmowa głosem.** Dotknij **Mów** i powiedz `przesuń dentystę na 16`. Gdy przestaniesz mówić, asystent od razu odpowiada, czyta propozycję i pyta „Potwierdzasz?”: powiedz **tak** albo **nie** (albo kliknij). Potem znowu słucha, więc możesz mówić dalej. Rozmowa trwa, dopóki nie dotkniesz **Zakończ** (cisza jej nie kończy). Pod przyciskiem widać, gdzie rozpoznawana jest mowa: „na urządzeniu” albo „w Twoim projekcie Google Cloud”. Jeśli jest link **Pobierz polski**, kliknij go raz, żeby telefon rozpoznawał mowę bez wysyłania dźwięku.
4. **Usuwanie.** `usuń dentystę jutro` → **Usuń** → pojawia się „Na pewno usunąć?” → **Tak**. Dopiero drugie potwierdzenie usuwa.
5. **Wygasanie.** Zostaw propozycję na 5 minut i kliknij **Tak**: „Minęło 5 minut”. Nic się nie zapisuje.
6. **Odpowiedź na mail.** Po briefie: `przygotuj odpowiedź do (nadawca), że pasuje mi czwartek`. Po **Tak** wersja robocza jest w Gmailu w tym wątku. Aplikacja niczego nie wysyła.
7. **Z briefu.** W briefie w sekcji „Proponowane działania” kliknij **Użyj polecenia**: polecenie trafia do pola poniżej.
8. **Przegląd maili.** Najpierw raz: **Ustawienia → Konta i filtry**, przy każdym koncie widać „Brakuje uprawnień: przenoszenie maili do kosza”. Kliknij **Podłącz ponownie** i zaznacz wszystkie pola. Potem dotknij mikrofonu i powiedz `przejrzyjmy maile`. Asystent mówi, od kogo jest najnowszy mail i o czym, i pyta „Zostawić czy usunąć?”. Na „zostaw” od razu czyta następny. Na „usuń” pyta „Do kosza…? Potwierdzasz?”; po „tak” mail trafia do kosza Gmaila (do przywrócenia przez 30 dni), a asystent przechodzi do następnego. Maile wykluczone są pomijane.
9. **Logi bez danych.** W **Logs Explorer** wpisz `jsonPayload.message:"command"`: tylko czas, liczba kroków i akcji, bez treści poleceń.

Zasady: model tylko proponuje. Zapis w Google robi wyłącznie przycisk potwierdzenia z tej samej sesji, w ciągu 5 minut. Spotkania z gośćmi można zmieniać, ale goście nie dostają powiadomień (aplikacja ostrzega). Treść maili jest dla modelu danymi, nie poleceniami, a maile wykluczone są niedostępne także tutaj.

## Etap 7: zabezpieczenia i lista kontrolna

Kod etapu 7 wdraża się sam po scaleniu PR. Jedyny krok do zrobienia ręcznie to alerty (opcjonalne).

**Alerty (jednorazowo, PowerShell w folderze `infra`):**

1. W pliku `infra/terraform.tfvars` dopisz trzy linie, wstawiając swój adres i numer konta rozliczeniowego (Konsola Google Cloud → Płatności):
   ```
   alert_email        = "twój@adres"
   billing_account_id = "XXXXXX-XXXXXX-XXXXXX"
   monthly_budget     = 30
   ```
2. Uruchom `terraform apply` i potwierdź `yes`. Powstaną: alert e-mail przy błędzie aplikacji (najwyżej raz na godzinę) i budżet z powiadomieniem przy 50%, 90% i 100% kwoty.

**Co robi etap 7:**

- **Limity żądań** (liczone w Firestore, działają na wszystkich instancjach): logowanie 30 prób na 10 minut z jednego adresu IP, zwykłe zapytania 600 na 10 minut, wywołania Claude, Speechify i rozpoznawania mowy 600 na godzinę, generowanie briefów i nagrań 20 na godzinę. Po przekroczeniu: kod 429 i nagłówek `Retry-After`.
- **Wyczyść wszystko** (Ustawienia, na dole): odłącza konta Google z unieważnieniem dostępu, usuwa briefy, nagrania, rozmowy z asystentem, oczekujące akcje i subskrypcje powiadomień. Wymaga wpisania słowa USUŃ. Logowanie i ustawienia zostają.
- **Testy** pilnują, że logi przepuszczają tylko znane pola i że w kodzie nie ma `console.*` poza modułem logów.

**Lista kontrolna bezpieczeństwa:**

| Sprawdź | Jak |
| --- | --- |
| Logowanie tylko z allowlisty | Spróbuj zalogować się innym kontem Google: odmowa. |
| Passkey jako drugi składnik | Na nowym urządzeniu po Google aplikacja żąda passkeya. |
| Wysyłka maili tylko przy umawianiu spotkań | Odpowiedzi to tylko wersje robocze. Jedyne maile, jakie wychodzą, to prośba o termin i potwierdzenie spotkania, każdy po „Potwierdź”. Test w CI blokuje wysyłkę w każdym innym pliku niż `lib/meeting/send-mail.ts`. |
| Zapis w Google tylko po potwierdzeniu | Propozycje asystenta wygasają po 5 minutach; usunięcie wydarzenia wymaga dwóch potwierdzeń. |
| Wykluczone maile nie wychodzą | Dodaj nadawcę do wykluczeń: znika z podglądu, briefu, przeglądu i propozycji kalendarza. |
| Logi bez treści | Logs Explorer: wpisy mają tylko nazwę zdarzenia, czas, liczby i kody błędów. |
| Limity | Kilkadziesiąt szybkich prób logowania z jednego adresu kończy się kodem 429. |
| Alerty | Po `terraform apply` w Monitoring → Alerting widać „DailyBrief: błędy aplikacji”, a w Płatnościach → Budżety „DailyBrief: budżet miesięczny”. |
| Klucze tylko w Secret Manager | Klucze Claude i Speechify nie trafiają do przeglądarki ani do repozytorium. |

## Przypomnienia: maile bez odpowiedzi, notatka przed spotkaniem, brief tygodniowy

Działają razem z harmonogramem (Cloud Scheduler wywołuje `/api/tick` co 5 minut). Włączasz je i ustawiasz w **Ustawienia → Powiadomienia → Przypomnienia**. Powiadomienia nie pokazują tematów maili, nadawców ani tytułów spotkań.

| Przypomnienie | Jak działa | Jak sprawdzić |
| --- | --- | --- |
| Maile bez odpowiedzi | Raz dziennie o wybranej godzinie (domyślnie 9:00) sprawdza ważne maile (VIP albo „ważne” w Gmailu) z ostatnich tygodni, w których ostatnie słowo ma ktoś inny od co najmniej N dni (domyślnie 3). Wykluczone maile są pomijane. | Zakładka **Maile → Czekają na odpowiedź** pokazuje tę samą listę na żywo. |
| Notatka przed spotkaniem | N minut przed spotkaniem (domyślnie 10) przychodzi powiadomienie. Po dotknięciu aplikacja przygotowuje krótką notatkę (kto, ostatnie maile z gośćmi, co przygotować) i czyta ją lektorem. Claude jest wołany dopiero po otwarciu notatki. | Dodaj sobie spotkanie za 12 minut z gościem, z którym ostatnio pisałeś. |
| Brief tygodniowy | W piątek o wybranej godzinie (domyślnie 15:00): maile z 7 dni i kalendarz do końca przyszłej niedzieli. | Po piątkowej godzinie brief „Tygodniowy” pojawia się w historii. |

**Asystent** (od tej wersji): domyślnie myśli modelem Claude Opus 5.5 (w Ustawieniach → Asystent można przełączyć na tańszy Sonnet 5.5), szuka maili w całej skrzynce (`search_emails`, wykluczone odpadają) i w internecie (wyszukiwarka Anthropic, najwyżej 3 wyszukiwania na krok, ok. 4 gr za wyszukiwanie). Jeśli wyszukiwanie jest wyłączone w ustawieniach organizacji w Claude Console, asystent działa dalej bez niego.

Opcjonalnie: `terraform apply` dodaje automatyczne kasowanie starych znaczników przypomnień (kolekcja `notices`, pole TTL). Bez tego wszystko działa, znaczniki są tylko małymi dokumentami.

## Tryb jazdy i szybszy asystent

- Ekran `/jazda` (karta „Tryb jazdy” na ekranie głównym i skrót ikony): duże „Mów”, „Brief”, „Maile” i „Stop” w jednym miejscu, karty potwierdzeń z dużymi „Tak”/„Nie”. Ekran nie gaśnie (Screen Wake Lock), dopóki widok jest otwarty.
- Asystent odpowiada szybciej: kalendarze wszystkich kont pobierane naraz, token Google trzymany w pamięci instancji przez 45 minut (bez KMS i odświeżania przy każdej komendzie), niski wysiłek myślenia modelu, stała część instrukcji w pamięci podręcznej Anthropic, a lektor zaczyna od pierwszego zdania, gdy reszta jeszcze się nagrywa.

## Zakładka „Kalendarz”

- Trzecia zakładka na ekranie głównym: dziś i 13 kolejnych dni ze wszystkich wybranych kalendarzy. „+ Dodaj”, a po dotknięciu wydarzenia zmiana tytułu, dnia, godziny i długości albo usunięcie.
- Każda zmiana to propozycja, którą potwierdzasz dotknięciem (usunięcie dwa razy), tak samo jak przy komendach głosowych. Zapis w Google robi tylko `/api/actions/{id}/confirm`.
- Kalendarz i asystent dzielą rozmowę: przy otwartym wydarzeniu można powiedzieć „przesuń to na piątek”, a po potwierdzonej zmianie głosem lista odświeża się sama.

## Zmiana domeny (dailybriew → dailybrief)

Dwa przebiegi `terraform apply`, żeby aplikacja ani na chwilę nie przestała działać:

1. Google Cloud → APIs & Services → Credentials → klient OAuth: dodaj w „Authorized redirect URIs” adres `https://dailybrief.certisec.net/api/auth/callback` (stary zostaw).
2. W `infra/terraform.tfvars` dopisz `extra_domains = ["dailybrief.certisec.net"]` i uruchom `terraform apply`. `terraform output dns_records` pokaże rekord dla nowej domeny: dodaj go w Squarespace Domains. Stary adres działa dalej.
3. Gdy w Firebase Console → Hosting nowa domena ma status „Connected” (certyfikat), zmień w `terraform.tfvars`: `app_domain = "dailybrief.certisec.net"`, `redirect_domains = ["dailybriew.certisec.net"]`, usuń `extra_domains`, i znowu `terraform apply`. Aplikacja przechodzi na nowy adres, a stary przekierowuje (z zachowaniem ścieżki, więc linki z zaproszeń działają).
4. Na każdym urządzeniu: zaloguj się przez Google i dodaj nowy passkey (passkey jest przypisany do adresu). Na telefonie dodaj aplikację ponownie do ekranu głównego i włącz powiadomienia.

Konta Gmail, kalendarze i dane zostają bez zmian.

## Zakładka „Spotkanie”

- Czwarta zakładka na ekranie głównym. Wpisujesz adres e-mail, temat, długość i zakres dni. Aplikacja liczy Twoje wolne okna (tylko z Twoich kont, tych z allowlisty) i po **Potwierdź** wysyła z Twojego Gmaila mail z linkiem `/spotkanie/…`.
- Druga osoba otwiera link bez logowania, widzi tylko proponowane godziny (bez tytułów i szczegółów Twoich spotkań), zaznacza te, które jej pasują, i odsyła. Dostajesz powiadomienie (bez adresu i tytułu).
- W zakładce dotykasz jednego z wybranych terminów i potwierdzasz: wpis trafia do Twojego kalendarza, a druga osoba dostaje mail z potwierdzeniem.
- Link działa 14 dni. W bazie jest tylko skrót tokenu z linku. Asystent też to umie: „poproś anna@firma.pl o termin spotkania w przyszłym tygodniu”.
- Konta innych osób podłączone do aplikacji (np. żony) dają od razu wspólne wolne okna w tej samej zakładce, bez maila.
- Wymaga uprawnienia `gmail.send`: po wdrożeniu dotknij **Podłącz ponownie** przy swoim koncie w **Konta**.

## Ustawienia (zębatka)

- **Asystent**: model asystenta (Opus albo Sonnet, ten sam przełącznik jest obok paska „Asystent”), szybkość mowy, głos lektora.
- **Brief**: godziny briefów, model briefu, długość nagrania, krótkie przerwy, historia, pełna treść ważnych maili.
- **Konta**: konta Google, kalendarze, VIP i wykluczenia.
- **Powiadomienia**: powiadomienia na telefon oraz przypomnienia (maile bez odpowiedzi, notatka przed spotkaniem, brief tygodniowy).
- Niżej: **Bezpieczeństwo**, **Podgląd danych** i „Usuń wszystkie dane”. Stary adres `/harmonogram` przekierowuje do **Brief**.

## Kopie zapasowe i odtworzenie

Baza produkcyjna ma trzy zabezpieczenia (Terraform: `infra/data.tf`, `infra/backups.tf`):

- **Odzyskiwanie do punktu w czasie (PITR):** dowolna minuta z ostatnich 7 dni.
- **Codzienna kopia całej bazy**, trzymana 14 dni.
- **Eksport przed każdą migracją danych:** `npm run backup` zapisuje bazę do `gs://PROJEKT-firestore-exports/RRRR-MM-DD-GGMM` (trzymane 90 dni). `npm run backup -- --list` pokazuje kopie i eksporty.

Odtwarzamy zawsze do **nowej** bazy, produkcja zostaje nietknięta. Potem wystarczy wskazać aplikacji nową bazę zmienną `FIRESTORE_DATABASE` i wrócić do starej, gdyby coś było nie tak:

```powershell
# z eksportu przed migracją (ścieżkę podał npm run backup):
gcloud firestore databases create --database=odtworzona --location=europe-central2 --project=daily-briew-4821
gcloud firestore import gs://daily-briew-4821-firestore-exports/RRRR-MM-DD-GGMM --database=odtworzona --project=daily-briew-4821
# albo z codziennej kopii (nazwę pokaże npm run backup -- --list):
gcloud firestore databases restore --source-backup=projects/daily-briew-4821/locations/europe-central2/backups/NAZWA --destination-database=odtworzona --project=daily-briew-4821
# przełączenie aplikacji na odtworzoną bazę (i z powrotem: FIRESTORE_DATABASE=(default)):
gcloud run services update brief --region=europe-central2 --project=daily-briew-4821 --update-env-vars=FIRESTORE_DATABASE=odtworzona
```

Wycofanie samej aplikacji (bez danych): w konsoli Cloud Run → usługa `brief` → Wersje → poprzednia wersja → „Zarządzaj ruchem” → 100%.

## Środowisko testowe

Każdy etap sprawdzamy najpierw na teście, dopiero potem na produkcji. Test działa w tym samym projekcie, ale na osobnych zasobach (`infra/test-env.tf`):

| Co | Produkcja | Test |
| --- | --- | --- |
| Adres | https://dailybrief.certisec.net | https://brief-test-198038451096.europe-central2.run.app |
| Usługa Cloud Run | `brief` | `brief-test` (najwyżej 1 instancja) |
| Baza Firestore | `(default)` | `test` |
| Nagrania | `…-brief-audio` | `…-brief-audio-test` (14 dni) |
| Klucz KMS | `oauth-tokens` | `oauth-tokens-test` |
| Klient OAuth | produkcyjny | osobny „Brief TEST” |
| Klucze Claude, Speechify | wspólne | wspólne |
| Harmonogram | Cloud Scheduler co 5 min | brak (briefy ręcznie) |
| Wdrożenie | po scaleniu do `main` | z każdego PR, automatycznie |

Konto serwisowe testu nie ma dostępu do bazy, nagrań, klucza ani sekretów logowania produkcji. Na górze aplikacji testowej widać żółty pasek „ŚRODOWISKO TESTOWE”.

Uruchomienie (raz):

1. Konsola Google Cloud → Google Auth Platform → Clients → „Create client” → typ „Web application”, nazwa `Brief TEST`, „Authorized redirect URIs”: `https://brief-test-198038451096.europe-central2.run.app/api/auth/callback`. Skopiuj Client ID.
2. W `infra/terraform.tfvars` dopisz `test_google_oauth_client_id = "SKOPIOWANY_CLIENT_ID"`.
3. W folderze `infra`: `terraform apply` (tworzy zasoby testu i włącza kopie zapasowe produkcji).
4. W folderze repozytorium: `npm run secrets:set -- --test google-oauth-client-secret` (wklej Client secret klienta TEST), potem `npm run vapid:init -- --test`.
5. GitHub → Settings → Secrets and variables → Actions → Variables: dodaj `GCP_TEST_WIF_PROVIDER` i `GCP_TEST_DEPLOYER_SA` z `terraform output test_env`.

Logowanie na teście: te same adresy co na produkcji, osobny passkey (inna domena). Skrzynki podłączasz na teście osobno; dane testu nie mieszają się z produkcją. Konto `biuro@certisec.net` wymaga na teście dodania klienta TEST jako zaufanego w konsoli administratora Workspace (jak w kroku 5 wdrożenia), więc do testów wystarczy `pbiadun@gmail.com`.

## Wielu użytkowników: dane każdego osobno (etap 2a)

Dane użytkownika leżą w `users/{uid}/…` (konta, ustawienia, briefy, notatki, spotkania itd.). Każde żądanie bierze `uid` wyłącznie z sesji, nigdy od przeglądarki; inny użytkownik nie odczyta ani nie zmieni cudzych danych (sprawdzają to testy `tests/unit/multiuser.test.ts`). Właściciel aplikacji ma stały identyfikator `owner`, oba Twoje adresy logują do tego samego konta, a flaga `features.pers` oznacza pełną wersję.

Który układ działa, decyduje dokument `meta/layout` w bazie (`legacy` = stare kolekcje, `users` = nowy). Bez niego: zmienna `DATA_LAYOUT_DEFAULT` (produkcja: `legacy`, test: `users`).

Przeniesienie produkcji (robi kopię zapasową, kopiuje dane, przypisuje passkeye i sesje do Ciebie, przełącza aplikację; bez ponownego logowania i podłączania skrzynek):

```powershell
npm run migrate:users -- --dry-run
npm run migrate:users
```

Wycofanie (aplikacja wraca do starych kolekcji, zmiany zrobione po migracji są kopiowane z powrotem): `npm run migrate:users -- --rollback`. Stan: `npm run migrate:users -- --status`. Stare kolekcje zostają nietknięte; usuniemy je osobnym krokiem, gdy nowy układ będzie sprawdzony.

## Klucze użytkowników (etap 2b)

Każdy użytkownik ma własny klucz szyfrowania (256 bitów) w osobnej bazie Firestore `keys` (test: `keys-test`), opakowany kluczem Cloud KMS `user-keys`. Klucz użytkownika opakowuje klucze danych jego refresh tokenów, a dane dodatkowe (AAD) to użytkownik i konto, więc tokenu jednej osoby nie da się odczytać kluczem innej. Usunięcie klucza (etap 8, kasowanie konta) czyni tokeny tej osoby nieczytelnymi.

Włączenie: `terraform apply` (tworzy bazę `keys`, klucz KMS i ustawia `KEYS_DATABASE` oraz `USER_KEYS_KMS_KEY` w usłudze). Bez tych zmiennych wszystko działa jak dotąd. Tokeny podłączone wcześniej są szyfrowane ponownie przy pierwszym użyciu, bez ponownego podłączania skrzynek. Poprzednia postać zostaje w polu `tokenV0`.

Wycofanie: 1) wyłącz klucze w usłudze: `gcloud run services update brief --region=europe-central2 --remove-env-vars=KEYS_DATABASE,USER_KEYS_KMS_KEY --project=daily-briew-4821`, 2) `npm run user-keys:rollback` (przywraca `tokenV0`). Przed włączeniem zrób kopię: `npm run backup`.

## Mniej przechowywanych danych i ochrona stron publicznych (etap 1)

- Historia rozmowy z asystentem (24 h) nie zawiera treści ani fragmentów maili, tylko odnośniki (`ref`). Asystent pobiera treść ponownie przez `get_email_details`.
- Nowe podłączenie skrzynki prosi tylko o odczyt poczty i kalendarz. Wersje robocze, kosz i wysyłanie (spotkania) włącza się w Konta → „Dodatkowe uprawnienia” → „Włącz”. Ponowne podłączenie zachowuje uprawnienia już przyznane, więc istniejące konta nic nie tracą.
- Nagrania MP3 dostają w GCS `customTime` = koniec ważności briefu, a reguła bucketu `days_since_custom_time = 0` kasuje je razem z briefem (wymaga `terraform apply`). Stara reguła 30 dni zostaje jako zabezpieczenie.
- Publiczna strona spotkania: limit 60 żądań / 10 min osobno na adres IP i na link. Gdy licznik w Firestore nie działa, strona odmawia (429), zamiast działać bez limitu.
- Adres klienta do limitów (`lib/security/client-ip.ts`): gdy ostatni wpis X-Forwarded-For to proxy Firebase Hosting (domyślnie 66.249.64.0/19, zmiana: env `TRUSTED_PROXY_CIDRS`), klientem jest wpis przedostatni; w innym razie ostatni (dopisany przez Cloud Run). Pierwszego wpisu nie używamy, bo klient może go podrobić.
- Wejście wprost na adres run.app (z pominięciem domeny): env `DIRECT_ACCESS` = `allow` | `log` | `block`. Domyślnie `log` na produkcji (wpis `direct.request`), `allow` na run.app (środowisko testowe). `/api/tick` i `/api/internal/*` są zawsze wyjęte. Proxy Hostingu przychodzi z wielu sieci Google (lista w `client-ip.ts`); po tygodniu bez wpisów `direct.request` z `xfh: true` przełączamy domyślny tryb na `block`. Tryb można zmienić bez wdrożenia kodu: `gcloud run services update brief --region europe-central2 --project daily-briew-4821 --update-env-vars DIRECT_ACCESS=log`.
- Każda zmiana sposobu przechowywania danych jest opisywana w `/prywatnosc`.

## Wtyczki poczty i kalendarza (etap 3)

- Kontrakty: `lib/providers/types.ts` (`MailProvider`, `CalendarProvider`, neutralne typy, `MailQuery`, `capabilities`, `ProviderApiError`).
- Konto otwiera się przez `openAccount(deps, account)` z `lib/providers`: token, potem poczta i kalendarz dostawcy konta. Reszta aplikacji nie importuje API Google wprost (pilnuje tego test „granica wtyczek”).
- Wtyczka Google: `lib/providers/google.ts` opakowuje kod z `lib/google` bez zmiany działania. `gmailQuery()` tłumaczy `MailQuery` na zapytanie Gmaila.
- `AccountRecord.provider`: brak pola = Google, więc konta sprzed etapu 3 działają bez migracji.
- Wysyłka maili zostaje w jednym pliku: `lib/meeting/send-mail.ts` (dla każdego dostawcy osobna gałąź).
- Nowa wtyczka (Outlook, IMAP) musi przejść `tests/contract/provider-contract.ts`.

## Konta Microsoft / Outlook (etap 4)

Logowanie do aplikacji zostaje przez Google. Konto Microsoft (Outlook.com, Hotmail, Microsoft 365) podłączasz w Ustawienia → Konta jako dodatkowe źródło poczty i kalendarza.

**Rejestracja aplikacji w Microsoft Entra (raz):**

0. Microsoft pozwala rejestrować aplikacje tylko w katalogu (tenant). Jeśli nie masz Microsoft 365 dla firm, załóż bezpłatne konto Azure (https://azure.microsoft.com/free, tym samym kontem Microsoft): powstaje „Default Directory”. Karta służy tylko do weryfikacji; rejestracja aplikacji nic nie kosztuje.
1. Wejdź na https://entra.microsoft.com (zaloguj się kontem Microsoft) → **App registrations** → **New registration**.
2. Name: `Daily Brief`. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**.
3. Redirect URI: platforma **Web**, adres `https://dailybrief.certisec.net/api/accounts/microsoft/callback`. Zapisz (**Register**).
4. W **Authentication** dodaj drugi Redirect URI (Web) dla testu: `https://brief-test-198038451096.europe-central2.run.app/api/accounts/microsoft/callback`.
5. **Certificates & secrets** → **New client secret**, ważność 24 miesiące. Skopiuj od razu kolumnę **Value** (później jej nie zobaczysz). Zapisz w kalendarzu przypomnienie miesiąc przed wygaśnięciem.
6. Z **Overview** skopiuj **Application (client) ID**.

**Na laptopie (PowerShell, w `C:\Users\pbiad\Daily-Briew`):**

1. W `infra\terraform.tfvars` dopisz `microsoft_client_id = "<Application (client) ID>"`.
2. `cd infra; terraform apply; cd ..` (tworzy sekret `microsoft-oauth-client-secret` i dodaje zmienne do obu usług Cloud Run).
3. `npm run secrets:set -- microsoft-oauth-client-secret` i wklej **Value** sekretu. Skrypt przeładowuje produkcję i test.

Do czasu kroku 3 sekret ma wartość `PLACEHOLDER`, a przycisk „Podłącz konto Microsoft” jest ukryty.

**Jak to działa:**

- Wtyczka: `lib/providers/microsoft.ts` (Microsoft Graph, zwykłe `fetch`, bez MSAL). OAuth: `lib/auth/microsoft.ts`, podłączanie: `lib/accounts/microsoft-connect.ts`, trasy `app/api/accounts/microsoft/*`.
- Uprawnienia jak w Gmailu: na start `Mail.Read`, `Calendars.ReadWrite`, `User.Read`, `offline_access`. Wersje robocze i kosz (`Mail.ReadWrite`) oraz wysyłka próśb o spotkanie (`Mail.Send`) dopiero po „Włącz”.
- Wątek = rozmowa Outlooka (`conversationId`). Kosz = „Elementy usunięte”. Outlook nie ma etykiet ani kategorii Gmaila, więc filtr etykiet jest ukryty, a „ważne” znaczy wiadomość oznaczoną jako ważna.
- Powtarzanie: reguły RRULE zamieniane na format Outlooka (`lib/microsoft/recurrence.ts`): codziennie, co tydzień w wybrane dni, co miesiąc (dzień miesiąca), co rok, z liczbą wystąpień albo datą końca. Inne reguły asystent odrzuca z wyjaśnieniem.
- Outlook sam powiadamia gości o zmianie lub usunięciu spotkania, które organizujesz (Google robi to tylko na życzenie). Asystent mówi o tym w propozycji.
- Załącznik do prośby o spotkanie wysyłanej z konta Outlook: do 3 MB.
- Microsoft przy każdym odświeżeniu daje nowy refresh token; aplikacja zapisuje go (zaszyfrowany) najwyżej raz na dobę. Konto nieużywane przez 90 dni trzeba podłączyć ponownie.
- Odłączenie usuwa token u nas; zgodę cofasz też na account.microsoft.com → Prywatność → Aplikacje i usługi.

## Zakładanie kont przez inne osoby

Formularz „Załóż konto” (ekran logowania) → wniosek → Twoja akceptacja w **Ustawienia → Użytkownicy** → mail z linkiem weryfikacyjnym (ważny 7 dni, wysyłany z Twojej skrzynki Google z uprawnieniem wysyłania; bez niego panel pokazuje link do skopiowania) → osoba loguje się Google tym samym adresem, ustawia passkey i podłącza pocztę.

- Domyślnie **wyłączone**: przełącznik „Przyjmowanie wniosków” i liczba miejsc (start 20) są w panelu Użytkownicy.
- Blokada działa od razu (każde żądanie sprawdza stan konta) i wstrzymuje briefy z harmonogramu.
- Dzienne limity kont innych niż Twoje: 3 briefy, 15 minut nagrań, 50 pytań do asystenta (`lib/quota.ts`).
- „Moje dane” (Ustawienia): profil, pobranie danych (JSON), usunięcie konta (razem z kluczem szyfrującym).
- Formularz chroni Cloudflare Turnstile. Wersja testowa bez własnych kluczy używa publicznych kluczy testowych Cloudflare (zawsze przechodzą).
- Produkcja, przed otwarciem: utwórz widżet Turnstile w panelu Cloudflare dla `dailybrief.certisec.net`, wpisz `turnstile_site_key` w `infra/terraform.tfvars`, `terraform apply`, potem `npm run secrets:set -- turnstile-secret-key`.
- Dane administratora w polityce prywatności i regulaminie: `lib/legal.ts`.

## Rozwiązywanie problemów

| Objaw | Przyczyna i rozwiązanie |
| --- | --- |
| Google: `redirect_uri_mismatch` | Adres w kliencie OAuth (krok 4) musi być dokładnie `https://dailybriew.certisec.net/api/auth/callback`. |
| Po Google wraca na logowanie z komunikatem o błędzie Google | Sekret klienta to nadal `PLACEHOLDER`: uruchom `npm run secrets:set -- google-oauth-client-secret`. |
| Firebase Hosting zwraca 403 | Usługa Cloud Run musi mieć ingress „All” i publiczne wywołanie (Terraform to ustawia). |
| Job `deploy` nie startuje | Brak zmiennych z kroku 8 (job jest pomijany, gdy `GCP_PROJECT_ID` jest pusty). |
| Podłączanie konta firmowego: „Dostęp zablokowany” albo `admin_policy_enforced` | Brak zaufania dla klienta OAuth w Workspace: krok 5. |
| Po podłączeniu „brak uprawnień” | Na ekranie zgody zostały odznaczone pola. Odłącz konto i podłącz ponownie, zaznaczając wszystkie. |
| Konto oznaczone „Google cofnął dostęp” | Zgoda została cofnięta albo hasło zmienione. Kliknij **Podłącz ponownie** przy koncie: ustawienia konta zostają. |
| Utrata telefonu z passkeyem | `npm run passkeys:reset` usuwa passkeye i wylogowuje wszystkie sesje. Przy następnym logowaniu utworzysz nowy passkey. |
| Brief zawsze „awaryjny: klucz Claude nie jest jeszcze ustawiony” | Sekret `anthropic-api-key` ma wartość `PLACEHOLDER`. Krok 2 w „Jak sprawdzić etap 3”. |
| Brief „awaryjny: klucz Claude jest nieprawidłowy” | Wklej klucz ponownie: `npm run secrets:set -- anthropic-api-key`. |
| „Brief teraz” pisze „To trwa dłużej niż zwykle” | Kolejka Cloud Tasks nie istnieje (błąd 403 przy `terraform apply`), więc brief generuje się w samym żądaniu, a Firebase Hosting przerywa je po 60 s. Brief zwykle i tak powstaje: zajrzyj do **Historii** po minucie. Docelowo ponów `terraform apply`. |
| Ustawienia → Powiadomienia: „Powiadomienia nie są jeszcze skonfigurowane” | Nie uruchomiono `npm run vapid:init` (krok 3 w „Jak sprawdzić etap 4”). |
| Powiadomienie testowe nie przychodzi | Na Androidzie: Ustawienia → Aplikacje → Brief (albo Chrome) → Powiadomienia muszą być włączone. Tryb oszczędzania baterii może je opóźniać. |
| Briefy o ustawionych godzinach nie przychodzą | Brak Cloud Schedulera (błąd 403 przy `terraform apply`). Ponów `terraform apply`. |
| „Głos briefu”: klucz Speechify nie jest ustawiony | Krok 3 w „Jak sprawdzić etap 5”. Bez klucza brief czyta głos telefonu. |
| „Nagranie Speechify się nie udało” | Sprawdź klucz i środki na koncie Speechify, potem **Nagraj ponownie**. W logach `audio.failed` pole `reason` mówi, co się stało (`auth`, `payment`, `rate-limit`). |
| Przycisk „Odblokuj” mówi, że się nie udało | To urządzenie nie ma passkeya Brief: zaloguj się przez Google. Passkey dodasz potem na ekranie głównym. |
| Komunikat „rate-limited” (429) | Przekroczony limit żądań (etap 7). Odczekaj kilka minut; limity są w `lib/security/ratelimit.ts`. |
| `terraform apply`: błąd przy `google_billing_budget` | Twoje konto Google musi być administratorem konta rozliczeniowego, a `budget_currency` musi się zgadzać z jego walutą. Możesz zostawić `billing_account_id` puste. |
| `terraform apply` chce usunąć Cloud Run | Usługa ma `deletion_protection = true`. Obraz aplikacji ustawia CI i Terraform go nie nadpisuje. |

## Bezpieczeństwo w skrócie

- Logowanie Google (OIDC, PKCE, `state`, `nonce`) z allowlistą w zmiennej środowiskowej i passkey jako drugi składnik.
- Jedno ciasteczko `__session` (`HttpOnly`, `Secure`, `SameSite=Strict`), w Firestore tylko skrót identyfikatora. Sesja: 8 h bezwzględnie, 60 min bez aktywności, nowy identyfikator po każdym etapie logowania.
- CSRF: `SameSite=Strict`, kontrola `Origin` i `Sec-Fetch-Site`, token w nagłówku `X-CSRF-Token`.
- `/api/tick` przyjmuje wyłącznie token OIDC konta `brief-invoker`.
- Logger z listą dozwolonych pól: żadnych adresów, treści ani tokenów w Cloud Logging.
- Maile wychodzą tylko z zakładki „Spotkanie” (prośba o termin, potwierdzenie), zawsze po „Potwierdź”. Test w CI blokuje wysyłkę w każdym innym miejscu.
- Limity żądań (po sesji albo po skrócie adresu IP), „Wyczyść wszystko” z unieważnieniem tokenów Google, alerty błędów i budżetu.
