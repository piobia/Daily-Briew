/* Service worker Briefu.
 * Nie przechowuje żadnych danych prywatnych w cache: wszystkie żądania idą do sieci.
 * Obsługa powiadomień push dochodzi w etapie 4. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
// Pusty handler fetch jest potrzebny, żeby Chrome uznał aplikację za instalowalną.
self.addEventListener("fetch", () => {});
