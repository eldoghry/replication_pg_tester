import { AppDataSource, HaproxyTest, config, divider } from "../common";

async function testReadDistribution(): Promise<any> {
  console.log("📊 === TESTING READ DISTRIBUTION ===\n");
  const repo = AppDataSource.getRepository(HaproxyTest);
  const x: any = {};

  await Promise.all(
    Array.from({ length: config.testIterations }).map(async () => {
      const result = await repo
        .createQueryBuilder("t")
        .addSelect("db_identity()", "db")
        .limit(1)
        .getRawMany();

      const clusterName = result[0].db;
      x[clusterName] = (x[clusterName] || 0) + 1;
      // console.log(`Read from: ${clusterName}`);
    }),
  );
  console.log("=> 📊 Read distribution results:");
  let totalReads = 0;
  for (const [cluster, count] of Object.entries(x)) {
    totalReads += count as number;
    console.log(`  ${cluster}: ${count} reads`);
  }
  console.log(`\n=> 📊 Total reads: ${totalReads}`);

  for (const [cluster, count] of Object.entries(x)) {
    console.log(
      `  ${cluster} read percentage: ${(((count as number) / totalReads) * 100).toFixed(2)}%`,
    );
  }
  console.log("\n✅ Read distribution test completed!\n");
}

async function main() {
  console.log("🚀 Starting HAProxy Round-Robin Test");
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
    await testReadDistribution();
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
