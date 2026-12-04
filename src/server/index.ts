import { createServer, getServerPort, redis, reddit, context } from '@devvit/web/server';
import { createApp } from './app.js';

const app = createApp({
  redis,
  reddit,
  context,
});

const server = createServer(app);
server.on('error', (err) => console.error(`Server error: ${err.stack}`));
server.listen(getServerPort());
