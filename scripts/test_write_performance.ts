import { AppDataSource, HaproxyTest, config, divider } from "../common";

async function testWriteLatency() {
  console.log("📊 Testing replication commit latency");
  divider();

  const repo = AppDataSource.getRepository(HaproxyTest);

  const latencies: number[] = [];

  const syncMode = await repo.query("SHOW synchronous_commit");

  console.log(
    "🔃 Current synchronous_commit setting:",
    syncMode[0].synchronous_commit,
  );

  divider();

  const shouldDisplayLatency = config.testIterations <= 10;

  if (!shouldDisplayLatency)
    console.log("Wait please until write transaction complete...");

  for (let i = 0; i < config.testIterations; i++) {
    const start = performance.now();

    await repo.save({
      test_value: Math.floor(Math.random() * 1000),
    });

    const end = performance.now();
    const latency = end - start;

    latencies.push(latency);

    if (shouldDisplayLatency) {
      console.log(`Write ${i + 1}: ${latency.toFixed(2)} ms`);
    } else if ((i + 1) % 10 === 0) {
      console.log(`Completed ${i + 1} / ${config.testIterations} writes...`);
    }

    await delay(config.delayBetweenQueries);
  }

  const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;

  divider();
  console.log("📊 Results:");
  console.log(" Average latency:", avg.toFixed(2), "ms");
  console.log(" Min latency:", Math.min(...latencies).toFixed(2), "ms");
  console.log(" Max latency:", Math.max(...latencies).toFixed(2), "ms");
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log("🚀 Starting Writing Lag Test on Different Sync Modes\n");
  divider();
  console.log("Configuration:");
  console.log(`  HAProxy Host: ${config.host}`);
  console.log(`  Write Port: ${config.haproxyWritePort}`);
  console.log(`  Read Port: ${config.haproxyReadPort}`);
  console.log(`  Test Iterations: ${config.testIterations}\n`);

  try {
    // Initialize DataSource
    console.log("🔌 Connecting to database...");
    await AppDataSource.initialize();
    console.log("✅ Connected successfully!");
    divider();
    await testWriteLatency();
  } catch (error) {
    console.error("\n❌ Test failed:", error);
    process.exit(1);
  } finally {
    await AppDataSource.destroy();
    process.exit(0);
  }
}

// Run the test
main();
