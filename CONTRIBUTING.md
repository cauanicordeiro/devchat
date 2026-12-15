# Contribuindo com o DevChat 💛

Obrigada por querer mexer no DevChat! Este projeto é da comunidade dev brasileira — toda contribuição conta, do primeiro PR da vida ao refactor caprichado.

## Rodando local

Pré-requisitos: Node.js 20+.

```bash
# 1) Backend (porta 3001)
cd backend
npm install
cp .env.example .env   # ajuste JWT_SECRET
npm run dev

# 2) Frontend (porta 5173), em outro terminal
cd frontend
npm install
npm run dev
```

Abra http://localhost:5173, crie uma conta e converse. 🎉

## Testes

```bash
cd backend && npm test
```

Os testes de integração sobem o servidor de verdade e simulam dois clientes conversando em tempo real. Se o seu PR passar neles, já é meio caminho andado.

## Como contribuir

1. **Escolha uma issue** — as marcadas com `good first issue` são perfeitas para começar.
2. **Comente na issue** dizendo que vai pegar (evita trabalho duplicado).
3. **Faça um fork**, crie uma branch (`feat/minha-ideia` ou `fix/o-bug`) e abra o PR.
4. **Descreva o que mudou** no PR: o quê, por quê e como testou.

## Regras da casa

- Commits curtos e descritivos (`feat: emoji nas mensagens`, `fix: presença ao trocar de sala`).
- Sem quebrar os testes existentes — e se a sua feature merece teste novo, melhor ainda.
- Interface: fundos neutros e confortáveis, cor de marca como acento, tema claro de dia e escuro de noite. Se mexer em cor, pense no olho de quem usa.
- Nada de segredos no código (tokens, senhas) — use `.env`.

## Ideias abertas

Não sabe por onde começar? Olha as issues `good first issue` ou propõe a sua: reações com emoji, contador de caracteres, som de notificação, edição de mensagem, avatar com iniciais coloridas… o céu é o limite.

Feito com 💛 por [caucode_](https://github.com/cauanicordeiro) e pela comunidade.
