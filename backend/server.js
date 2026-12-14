// backend/server.js - Ponto de entrada do servidor
const { createServer } = require('./app');

const PORT = process.env.PORT || 5002;
const { httpServer } = createServer();

httpServer.listen(PORT, () => console.log(`DevChat rodando na porta ${PORT}`));
