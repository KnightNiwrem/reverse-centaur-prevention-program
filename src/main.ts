import { createApp } from './server';

const app = createApp();
const server = Bun.serve({
  port: Number(process.env.PORT ?? 8080),
  hostname: '0.0.0.0',
  fetch: app.fetch,
  maxRequestBodySize: 128 * 1024,
});
console.log(`Stablekeeper listening at ${server.url}`);
const { exa, llm, tts } = await app.connectorStatus();
console.log(
  'Exa connector',
  exa.mode,
  'OpenAI coach',
  llm.mode,
  llm.model ?? 'none',
  'Speechify',
  tts.mode,
);
