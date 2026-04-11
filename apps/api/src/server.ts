import { createApp } from "./app";

const port = Number(process.env.PORT ?? 4010);
const host = process.env.HOST ?? "0.0.0.0";
const databaseMode = process.env.DATABASE_MODE === "memory" ? "memory" : "postgres";

async function start() {
  const app = await createApp({
    database: {
      mode: databaseMode,
      connectionString: process.env.DATABASE_URL
    }
  });

  await app.listen({ port, host });
  console.log(`API listening on http://${host}:${port} using ${databaseMode}`);
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
