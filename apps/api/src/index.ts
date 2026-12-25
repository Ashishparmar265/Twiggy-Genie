import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { prisma } from '@twiggy/db';
import { createApp } from './app';
import { startOrderSimulator } from './services/simulator.service';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../..', '.env') });

const port = Number(process.env.PORT ?? process.env.API_PORT ?? 4000);
const app = createApp();
const stopSimulator = startOrderSimulator(2000);

const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Twiggy Commerce API & MCP Server running on http://localhost:${port}`);
  console.log(`  - REST API: http://localhost:${port}/api/*`);
  console.log(`  - MCP Endpoint: http://localhost:${port}/mcp`);
  console.log(`  - SSE Events: http://localhost:${port}/api/events/stream`);
});

async function shutdown() {
  console.log('Shutting down Twiggy API server...');
  stopSimulator();
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
