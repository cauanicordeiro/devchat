// components/Notificacoes.jsx - Botão de notificações push na sidebar
import { useCallback, useEffect, useState } from 'react';
import {
  estadoNotificacoes, ativarNotificacoes, desativarNotificacoes, enviarTeste, sincronizarAssinatura,
} from '../services/push';

export default function Notificacoes() {
  const [estado, setEstado] = useState(null); // null = conferindo
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState('');

  useEffect(() => {
    let vivo = true;
    estadoNotificacoes()
      .then((atual) => {
        if (!vivo) return;
        setEstado(atual);
        if (atual === 'ativo') sincronizarAssinatura();
      })
      .catch(() => vivo && setEstado('sem-suporte'));
    return () => { vivo = false; };
  }, []);

  const alternar = useCallback(async () => {
    setOcupado(true);
    setAviso('');
    try {
      const novo = estado === 'ativo'
        ? await desativarNotificacoes()
        : await ativarNotificacoes();
      setEstado(novo);
      if (novo === 'negado') {
        setAviso('Permissão negada. Dá pra liberar nas configurações do navegador.');
      }
    } catch {
      setAviso('Não deu agora. Tenta de novo em instantes?');
    } finally {
      setOcupado(false);
    }
  }, [estado]);

  const testar = useCallback(async () => {
    setOcupado(true);
    setAviso('');
    try {
      await enviarTeste();
      setAviso('Teste enviado. Olha a central de notificações 👀');
    } catch (err) {
      setAviso(err.response?.data?.error || 'Não deu para enviar o teste agora.');
    } finally {
      setOcupado(false);
    }
  }, []);

  if (estado === null || estado === 'sem-suporte') return null;

  return (
    <div className="notificacoes">
      {estado === 'instalar' ? (
        <p className="notificacoes-dica">
          🔔 Para receber notificações no iPhone, adiciona o DevChat à tela de início
          (compartilhar → “Adicionar à Tela de Início”) e abre pelo ícone.
        </p>
      ) : (
        <>
          <button
            type="button"
            className="tema-toggle notificacoes-botao"
            onClick={alternar}
            disabled={ocupado}
            aria-pressed={estado === 'ativo'}
          >
            {estado === 'ativo' ? '🔔' : '🔕'}
            <span className="tema-texto">
              {ocupado ? ' Só um instante...' : estado === 'ativo' ? ' Notificações ativas' : ' Ativar notificações'}
            </span>
          </button>
          {estado === 'ativo' && (
            <button
              type="button"
              className="notificacoes-teste"
              onClick={testar}
              disabled={ocupado}
            >
              enviar teste
            </button>
          )}
        </>
      )}
      {aviso && <p className="notificacoes-dica" role="status">{aviso}</p>}
    </div>
  );
}
