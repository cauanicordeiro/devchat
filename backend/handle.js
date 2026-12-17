// backend/handle.js - Nome público do usuário (handle)
//
// Contas antigas podem ter o e-mail inteiro como username (o cadastro
// aceitava "@"). O username interno continua valendo para login, mas
// nada que sai do servidor pode carregar o e-mail: mensagens, presença,
// perfil e push mostram só o handle, que é a parte antes do "@".
function handlePublico(username) {
  return String(username || '').split('@')[0];
}

module.exports = { handlePublico };
