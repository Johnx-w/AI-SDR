import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// This preview never forwards application requests to a real workspace.
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'isolated-inbox-preview',
      configureServer(server) {
        server.middlewares.use('/api', (req, res) => {
          const reminder = req.method === 'GET' && req.url?.includes('summary=reminders');
          res.writeHead(reminder ? 200 : 503, {
            'Content-Type': 'application/json; charset=utf-8',
          });
          res.end(
            JSON.stringify(reminder ? { count: 0 } : { error: '此原型只提供沟通中心的模拟数据' }),
          );
        });
      },
    },
  ],
});
