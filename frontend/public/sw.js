// sw.js - Service worker do DevChat: recebe push e abre a sala ao tocar.
// Sem cache de páginas por enquanto: o papel dele aqui é só notificação.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let dados = {};
  try {
    dados = event.data ? event.data.json() : {};
  } catch {
    dados = { corpo: event.data ? event.data.text() : '' };
  }
  const titulo = dados.titulo || 'DevChat';
  const opcoes = {
    body: dados.corpo || 'Mensagem nova na comunidade',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: dados.tag || 'devchat',
    data: { url: dados.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(titulo, opcoes));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  const sala = new URL(url, self.location.origin).searchParams.get('sala');
  event.waitUntil((async () => {
    const clientes = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const cliente of clientes) {
      if (cliente.url.startsWith(self.location.origin)) {
        // App já aberto: foca e pede para trocar de sala sem recarregar.
        if (sala) cliente.postMessage({ tipo: 'abrir-sala', salaId: Number(sala) });
        return cliente.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
