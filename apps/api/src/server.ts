import { getApiRuntimeConfig } from "../../../packages/config/src/index";

import { createApp } from "./app";

const runtimeConfig = getApiRuntimeConfig();

async function start() {
  const app = await createApp({
    database: {
      mode: runtimeConfig.database.mode,
      connectionString: runtimeConfig.database.url
    }
  });

  await app.listen({ port: runtimeConfig.port, host: runtimeConfig.host });
  console.log(`API listening on http://${runtimeConfig.host}:${runtimeConfig.port} using ${runtimeConfig.database.mode}`);
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
