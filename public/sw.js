/* Service worker Briefu.
 * Nie przechowuje żadnych danych prywatnych w cache: wszystkie żądania idą do sieci.
 * Powiadomienia push zawierają tylko godzinę i liczby, bez tematów, nadawców i tytułów spotkań. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
// Pusty handler fetch jest potrzebny, żeby Chrome uznał aplikację za instalowalną.
self.addEventListener("fetch", () => {});

self.addEventListener("push", (event) => {
  let data = { title: "Briefly", body: "", url: "/", tag: "brief", actions: false };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    /* pusty albo niepoprawny payload: pokazujemy ogólne powiadomienie */
  }
  // Tylko ścieżki tej aplikacji: payload nie może otworzyć obcej strony.
  const url = typeof data.url === "string" && data.url.startsWith("/") && !data.url.startsWith("//") ? data.url : "/";
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      icon: "/icons/icon-192-v3.png",
      badge: "/icons/badge-96.png",
      data: { url },
      actions: data.actions
        ? [
            { action: "play", title: "Odtwórz" },
            { action: "show", title: "Pokaż" },
          ]
        : [],
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const base = event.notification.data?.url ?? "/";
  const url = event.action === "play" ? `${base}${base.includes("?") ? "&" : "?"}play=1` : base;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ("focus" in w && "navigate" in w) return w.focus().then(() => w.navigate(url));
      }
      return self.clients.openWindow(url);
    }),
  );
});
