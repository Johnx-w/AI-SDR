import { createApp } from '../../server/app.mjs';

export async function withApp(options, callback) {
  const app = createApp(options);
  // Avoid reusing idle sockets when a Windows runner stalls between polls.
  app.maxRequestsPerSocket = 1;
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  try {
    return await callback(`http://127.0.0.1:${app.address().port}`);
  } finally {
    await app.shutdown();
  }
}
