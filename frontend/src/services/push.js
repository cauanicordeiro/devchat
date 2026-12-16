// services/push.js - Ativar/desativar notificações push neste aparelho
import api from './api';

function urlBase64ParaUint8Array(base64) {
  const preenchimento = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalizado = (base64 + preenchimento).replace(/-/g, '+').replace(/_/g, '/');
  const bruto = window.atob(normalizado);
  return Uint8Array.from(bruto, (c) => c.charCodeAt(0));
}

export function ehIOS() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent)
    || (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
}

export function estaInstalado() {
  return window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

// Estados possíveis: 'ativo' | 'inativo' | 'negado' | 'instalar' | 'sem-suporte'
// 'instalar' é o caso do iPhone: push em PWA só existe com o app na tela de
// início (iOS 16.4+); no Safari aberto o PushManager nem aparece.
export async function estadoNotificacoes() {
  if (!('serviceWorker' in navigator) || !('Notification' in window)) {
    return ehIOS() && !estaInstalado() ? 'instalar' : 'sem-suporte';
  }
  if (!('PushManager' in window)) {
    return ehIOS() && !estaInstalado() ? 'instalar' : 'sem-suporte';
  }
  if (Notification.permission === 'denied') return 'negado';
  const registro = await navigator.serviceWorker.getRegistration();
  const assinatura = registro ? await registro.pushManager.getSubscription() : null;
  return assinatura ? 'ativo' : 'inativo';
}

// Garante que a assinatura atual está registrada no servidor (cobre troca de
// conta no mesmo aparelho e rotação de assinatura pelo navegador).
export async function sincronizarAssinatura() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const registro = await navigator.serviceWorker.getRegistration();
  const assinatura = registro ? await registro.pushManager.getSubscription() : null;
  if (assinatura) {
    await api.post('/push/assinar', { subscription: assinatura.toJSON() }).catch(() => {});
  }
}

export async function ativarNotificacoes() {
  const permissao = await Notification.requestPermission();
  if (permissao === 'denied') return 'negado';
  // iOS às vezes não mostra o pedido (ex.: app recém-atualizado) e devolve
  // 'default': nesse caso orientamos fechar e reabrir pelo ícone.
  if (permissao !== 'granted') return 'pendente';
  const registro = await navigator.serviceWorker.ready;
  const { data } = await api.get('/push/chave-publica');
  const assinatura = await registro.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ParaUint8Array(data.chavePublica),
  });
  await api.post('/push/assinar', { subscription: assinatura.toJSON() });
  return 'ativo';
}

export async function desativarNotificacoes() {
  const registro = await navigator.serviceWorker.getRegistration();
  const assinatura = registro ? await registro.pushManager.getSubscription() : null;
  if (assinatura) {
    await api.delete('/push/assinar', { data: { endpoint: assinatura.endpoint } }).catch(() => {});
    await assinatura.unsubscribe();
  }
  return 'inativo';
}

export async function enviarTeste() {
  const { data } = await api.post('/push/teste');
  return data;
}
