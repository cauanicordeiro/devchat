// services/handle.js - Nome público do usuário (handle)
// O servidor já manda só o handle; isto protege sessões antigas que
// guardaram o e-mail inteiro como username no aparelho.
export function handlePublico(username) {
  return String(username || '').split('@')[0];
}
