// backend/handle.js - Nome público do usuário (handle)
//
// Contas antigas podem ter o e-mail inteiro como username (o cadastro
// aceitava "@"). O username interno continua valendo para login, mas
// nada que sai do servidor pode carregar o e-mail: mensagens, presença,
// perfil e push mostram só o handle, que é a parte antes do "@".
//
// Conta antiga pode ter username começando com "@" (ex.: "@dev"): a
// parte antes do "@" seria vazia e a pessoa apareceria sem nome.
// Por isso os "@" do começo são removidos antes de cortar, e um
// handle que mesmo assim ficar vazio vira "dev".
function handlePublico(username) {
  const limpo = String(username || '').replace(/^@+/, '');
  const handle = limpo.split('@')[0].trim();
  return handle || 'dev';
}

module.exports = { handlePublico };
