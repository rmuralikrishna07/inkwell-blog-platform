const app = require('./app');
const { seedIfEmpty } = require('./seed');
const { dbPath } = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

const seeded = seedIfEmpty();
if (seeded) {
  console.log('Seeded initial demo authors, stories, likes, and comments.');
}

const server = app.listen(PORT, HOST, () => {
  console.log(`Inkwell Blog Platform running at http://${HOST}:${PORT}`);
  console.log(`SQLite database: ${dbPath}`);
});

server.on('error', (err) => {
  console.error('Failed to start server:', err.message);
  process.exit(1);
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
