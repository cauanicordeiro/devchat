# DevChat

Chat em tempo real para desenvolvedores, com salas temáticas, presença online ao vivo e histórico de mensagens. Projeto full stack construído com React, Node.js, Express, Socket.io e SQLite.

## Funcionalidades

- Cadastro e login com autenticação JWT e senhas criptografadas (bcrypt)
- Salas temáticas de dev: `#geral`, `#javascript`, `#java`, `#carreira` e `#duvidas`
- Mensagens em tempo real via Socket.io, com histórico persistido (últimas 50 mensagens ao entrar na sala)
- Presença online por sala, atualizada em tempo real ao entrar, sair ou desconectar (inclusive com várias abas abertas)
- Indicador "digitando..." em tempo real
- Responder mensagens com citação (estilo WhatsApp), com salto para a mensagem original
- Reações com emoji nas mensagens e seletor de emojis no composer
- Figurinhas de um pacote fechado (sem upload de imagem, validado no servidor)
- Mensagens de voz de até 60 segundos (upload autenticado, com limite de tamanho e rate limit)
- Salas criadas pela comunidade, badges de não lidas e PWA instalável
- Notificações push (Web Push + VAPID): mensagem nova avisa quem ativou e está offline, e tocar na notificação abre direto na sala. No iPhone, funciona com o app instalado na tela de início (iOS 16.4+)
- Perfil de usuário com bio, stacks, LinkedIn e avatar por emoji ou iniciais (sem upload de imagem)
- Autenticação no handshake do Socket.io — conexões sem token válido são recusadas
- Layout responsivo com temas claro/escuro (dia/noite), feito com CSS próprio (sem framework de UI)

## Tecnologias

**Frontend**
- React 19 + Vite
- Socket.io Client para o tempo real
- Axios para consumo da API REST
- CSS próprio (tema escuro, layout com sidebar)

**Backend**
- Node.js + Express 5
- Socket.io (salas, presença e indicador de digitação)
- SQLite (banco embutido, criado e populado automaticamente)
- JWT (jsonwebtoken) e bcrypt para autenticação
- Testes de integração com o runner nativo do Node (`node:test`) e `socket.io-client`

## Arquitetura

```
┌─────────────────────┐        REST (auth, salas, histórico)        ┌──────────────────────┐
│   Frontend React    │ ──────────────────────────────────────────▶ │                      │
│   (Vite)            │                                             │   Backend Node.js    │
│                     │        Socket.io (mensagens, presença,      │   Express + Socket.io│
│                     │ ◀─────────────  "digitando...") ──────────▶ │                      │
└─────────────────────┘                                             └──────────┬───────────┘
                                                                               │
                                                                    ┌──────────▼───────────┐
                                                                    │   SQLite             │
                                                                    │   users · rooms ·    │
                                                                    │   messages           │
                                                                    └──────────────────────┘
```

O frontend usa REST para o que é "pergunta e resposta" (login, lista de salas, histórico) e Socket.io para tudo que é ao vivo (mensagens novas, quem entrou/saiu, quem está digitando). A presença é mantida em memória no servidor, contando as conexões de cada usuário por sala — assim, fechar uma aba não tira a pessoa da lista se outra aba continuar aberta.

## Estrutura do projeto

```
devchat/
├── frontend/               # Aplicação React (Vite)
│   └── src/
│       ├── components/     # Auth, Sidebar, Chat
│       ├── services/       # api.js (REST) e socket.js (Socket.io)
│       └── css/            # Tema escuro e layout
├── backend/                # API REST + servidor Socket.io
│   ├── routes/             # auth.js, rooms.js
│   ├── middleware/         # Verificação de JWT
│   ├── socket.js           # Salas, mensagens, presença, digitação
│   ├── db.js               # SQLite: tabelas + seed das salas
│   ├── app.js              # App Express + servidor HTTP
│   ├── server.js           # Ponto de entrada
│   ├── test/               # Testes de integração
│   └── Dockerfile          # Imagem pronta para deploy (porta 7860)
└── README.md
```

## Como rodar localmente

### Backend

```bash
cd backend
npm install
cp .env.example .env   # ajuste JWT_SECRET e FRONTEND_URL
npm start              # API + Socket.io em http://localhost:5002
```

O banco SQLite é criado automaticamente, já com as salas temáticas.

### Frontend

```bash
cd frontend
npm install
npm run dev            # App em http://localhost:5173
```

Se a API estiver em outro endereço, defina `VITE_API_URL` em `frontend/.env`.

### Testes

```bash
cd backend
npm test
```

Os testes sobem o servidor real e cobrem: cadastro/login, listagem de salas, dois clientes trocando mensagens na mesma sala via Socket.io, presença, indicador de digitação, histórico, recusa de conexão sem token e o fluxo de push (assinatura válida/inválida, quem recebe, quem não recebe e limpeza de assinatura morta, com o enviador de push substituído por um falso para não usar a rede).

## Endpoints da API

| Método | Rota                    | Descrição                                   | Autenticação |
| ------ | ----------------------- | ------------------------------------------- | ------------ |
| GET    | `/`                     | Health check                                | Não          |
| POST   | `/auth/register`        | Cadastra usuário e retorna token JWT        | Não          |
| POST   | `/auth/login`           | Autentica e retorna token JWT               | Não          |
| GET    | `/rooms`                | Lista as salas temáticas                    | Sim (Bearer) |
| GET    | `/rooms/:id/messages`   | Últimas 50 mensagens da sala                | Sim (Bearer) |
| POST   | `/audio`                | Upload de mensagem de voz (áudio bruto)     | Sim (Bearer) |
| GET    | `/audio/:arquivo`       | Entrega o áudio enviado                     | Sim (Bearer) |
| GET    | `/perfil/:username`     | Perfil público (bio, stacks, LinkedIn)      | Sim (Bearer) |
| PUT    | `/perfil`               | Atualiza o próprio perfil                   | Sim (Bearer) |
| GET    | `/push/chave-publica`   | Chave VAPID pública para assinar push       | Sim (Bearer) |
| POST   | `/push/assinar`         | Registra a assinatura push deste aparelho   | Sim (Bearer) |
| DELETE | `/push/assinar`         | Remove a assinatura push deste aparelho     | Sim (Bearer) |
| POST   | `/push/teste`           | Envia uma notificação de teste para si      | Sim (Bearer) |

## Eventos do Socket.io

Conexão autenticada com o JWT em `socket.handshake.auth.token`.

| Evento (cliente → servidor) | Payload            | Descrição                                  |
| --------------------------- | ------------------ | ------------------------------------------ |
| `room:join`                 | `{ roomId }`       | Entra na sala (responde com ack + presença)|
| `room:leave`                | —                  | Sai da sala atual                          |
| `message:send`              | `{ content, tipo?, stickerId?, audioUrl?, audioDuracao?, replyToId? }` | Envia mensagem (texto, figurinha ou áudio, com citação opcional) |
| `message:edit`              | `{ messageId, content }` | Edita um texto próprio na sala atual (1 a 500 caracteres) |
| `reaction:toggle`           | `{ messageId, emoji }` | Adiciona/remove reação em uma mensagem |
| `typing:start`              | —                  | Avisa que começou a digitar                |
| `typing:stop`               | —                  | Avisa que parou de digitar                 |

| Evento (servidor → cliente) | Payload                        | Descrição                        |
| --------------------------- | ------------------------------ | -------------------------------- |
| `message:new`               | mensagem completa              | Nova mensagem na sala            |
| `message:edited`            | `{ id, room_id, content, edited_at }` | Atualiza texto e marca de edição na sala |
| `presence:update`           | `{ roomId, users }`            | Lista de usuários online da sala |
| `typing:update`             | `{ roomId, user, typing }`     | Alguém começou/parou de digitar  |
| `reaction:update`           | `{ messageId, reactions }`     | Reações atualizadas de uma mensagem |

## Variáveis de ambiente

**Backend** (`backend/.env`): `JWT_SECRET`, `PORT`, `FRONTEND_URL` (origem liberada no CORS, REST e Socket.io). Opcional: `VAPID_SUBJECT` (identificação do remetente push; o padrão é a URL pública do app). As chaves VAPID são geradas no primeiro boot e guardadas no banco — a privada nunca sai do servidor.

**Frontend** (`frontend/.env`): `VITE_API_URL` (URL base da API).

## Deploy

O backend inclui um `Dockerfile` (Node 20 Alpine, porta 7860) pronto para serviços de container como o Hugging Face Spaces. Em ambientes onde só `/tmp` é gravável, o banco SQLite é criado automaticamente nesse caminho.

## Contribua 💛

O DevChat é **open source** e feito para a comunidade dev aprender junto. Quer fazer seu primeiro PR (ou o centésimo)?

- Leia o [guia de contribuição](CONTRIBUTING.md) — leva 2 minutos para rodar local.
- Pegue uma issue marcada como [`good first issue`](https://github.com/cauanicordeiro/devchat/labels/good%20first%20issue).
- Comente na issue, abra seu PR e apareça nos créditos.

## Sobre o projeto

Projeto open source criado por [Cauani Cordeiro](https://github.com/cauanicordeiro) (caucode_), desenvolvedora Full Stack, para demonstrar comunicação em tempo real com Socket.io: salas, presença e sincronização de estado entre clientes — e para a comunidade dev brasileira construir junto.
