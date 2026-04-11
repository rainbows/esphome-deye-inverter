import { startMqttConsumer } from "./mqtt/consumer";

async function main() {
  const consumer = await startMqttConsumer();

  const shutdown = async () => {
    console.log("Shutting down MQTT consumer...");
    await consumer.close();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });

  process.on("SIGTERM", () => {
    void shutdown();
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
