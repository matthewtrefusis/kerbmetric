import { createWorkerApp } from './app.js';

export { LiveSessionHub } from './durable/LiveSessionHub.js';

const app = createWorkerApp();

export default {
  fetch: app.fetch,
};
