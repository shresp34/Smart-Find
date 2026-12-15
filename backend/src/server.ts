import { createApp } from './app.js';
import { env } from './config/env.js';

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`SmartFind backend listening on http://localhost:${env.PORT}/api/v1`);
});

