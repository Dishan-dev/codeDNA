import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const next = require('next');
const app = next({ dev: true, dir: process.cwd(), hostname: '127.0.0.1' });
const handle = app.getRequestHandler();
const server = createServer((request, response) => void handle(request, response));

process.on('disconnect', () => process.exit());
await app.prepare();
server.on('error', (error) => { throw error; });
server.listen(0, '127.0.0.1', () => process.send(server.address().port));
