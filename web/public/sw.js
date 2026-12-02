// Service worker do Hachibu: só mostra o aviso de fim do descanso (Web Push). Sem cache: o app continua
// sempre buscando a versão nova na rede.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const dados = event.data ? event.data.json() : { title: "Hachibu", body: "" };
  event.waitUntil(
    self.registration.showNotification(dados.title, {
      body: dados.body,
      // Mesma tag: o aviso novo substitui o anterior em vez de empilhar.
      tag: dados.tag,
      renotify: true,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: dados.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    (async () => {
      const janelas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const janela of janelas) {
        if ("focus" in janela) {
          // Já está na sessão: só traz para a frente (navegar recarregaria o app).
          if (new URL(janela.url).pathname !== url) await janela.navigate(url).catch(() => {});
          return janela.focus();
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
