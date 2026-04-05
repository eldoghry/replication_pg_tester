import { AppDataSource, HaproxyTest, config, divider } from "../common";

interface QueryResult {
  iteration: number;
  serverIp: string;
  serverPort: string;
  isReplica: boolean;
  timestamp: Date;
  latencyMs: number;
}

async function getServerInfo(
  queryRunner: any,
  // dataSource: DataSource,
): Promise<{ ip: string; port: string; isReplica: boolean }> {
  const result = await queryRunner.query(`
    SELECT 
      inet_server_addr() AS server_ip,
      inet_server_port() AS server_port,
      pg_is_in_recovery() AS is_replica
  `);

  return {
    ip: result[0].server_ip,
    port: result[0].server_port,
    isReplica: result[0].is_replica,
  };
}

async function testReadDistribution(): Promise<QueryResult[]> {
  console.log("\n📊 === TESTING READ DISTRIBUTION ===\n");

  const results: QueryResult[] = [];

  for (let i = 0; i < config.testIterations; i++) {
    try {
      const queryRunner = AppDataSource.createQueryRunner("slave");
      // const queryRunner = AppDataSource.createQueryRunner();
      await queryRunner.connect();

      const startTime = Date.now();
      const serverInfo = await getServerInfo(queryRunner);
      // const serverInfo = await getServerInfo(AppDataSource);
      const latencyMs = Date.now() - startTime;

      results.push({
        iteration: i + 1,
        serverIp: serverInfo.ip,
        serverPort: serverInfo.port,
        isReplica: serverInfo.isReplica,
        timestamp: new Date(),
        latencyMs,
      });

      console.log(
        `Query ${i + 1}/${config.testIterations} | ` +
          `Server: ${serverInfo.ip}:${serverInfo.port} | ` +
          `Replica: ${serverInfo.isReplica ? "✅" : "❌"} | ` +
          `Latency: ${latencyMs}ms`,
      );

      // Small delay to allow connection pooling to distribute
      await delay(config.delayBetweenQueries);

      await queryRunner.release(); // ✅ returns to pool immediately
    } catch (error) {
      console.error(`❌ Query ${i + 1} failed:`, (error as Error).message);
    }
  }

  return results;
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function testWriteToMaster(): Promise<boolean> {
  console.log("\n✍️  === TESTING WRITE TO MASTER ===\n");

  // const queryRunner = AppDataSource.createQueryRunner("master");
  const queryRunner = AppDataSource.createQueryRunner();

  try {
    await queryRunner.connect();

    // Get server info before write
    const beforeInfo = await getServerInfo(queryRunner);
    console.log(
      `Write target: ${beforeInfo.ip}:${beforeInfo.port} (Replica: ${beforeInfo.isReplica ? "YES ⚠️" : "NO ✅"})`,
    );

    if (beforeInfo.isReplica) {
      console.error("❌ ERROR: Write query went to replica!");
      return false;
    }

    // Test write (create test table if not exists)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS haproxy_test (
        id SERIAL PRIMARY KEY,
        test_value INTEGER,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);

    // Insert test record
    const insertResult = await queryRunner.query(
      `INSERT INTO haproxy_test (test_value) VALUES ($1) RETURNING id`,
      [1000],
    );

    console.log(`✅ Write successful! Inserted ID: ${insertResult[0].id}`);

    // Verify we can read it back
    const selectResult = await queryRunner.query(
      `SELECT * FROM haproxy_test WHERE id = $1`,
      [insertResult[0].id],
    );

    console.log(
      `✅ Read-back successful! Value: ${selectResult[0].test_value}`,
    );

    return true;
  } catch (error) {
    console.error("❌ Write test failed:", (error as Error).message);
    return false;
  } finally {
    await queryRunner.release();
  }
}

async function printStatistics(results: QueryResult[]) {
  console.log("\n📈 === DISTRIBUTION STATISTICS ===\n");

  const serverStats = new Map<string, { count: number; latencies: number[] }>();

  results.forEach((r) => {
    const key = `${r.serverIp}:${r.serverPort}`;
    if (!serverStats.has(key)) {
      serverStats.set(key, { count: 0, latencies: [] });
    }
    const stats = serverStats.get(key)!;
    stats.count++;
    stats.latencies.push(r.latencyMs);
  });

  console.log("Server Distribution:");
  console.log("─".repeat(60));

  let replicaCount = 0;
  let primaryCount = 0;

  serverStats.forEach((stats, server) => {
    const percentage = ((stats.count / results.length) * 100).toFixed(1);
    const avgLatency = (
      stats.latencies.reduce((a, b) => a + b, 0) / stats.latencies.length
    ).toFixed(2);
    const isReplica = results.find(
      (r) => `${r.serverIp}:${r.serverPort}` === server,
    )?.isReplica;

    console.log(
      `${server.padEnd(25)} | ` +
        `Count: ${stats.count.toString().padStart(3)} | ` +
        `${percentage}% | ` +
        `Avg Latency: ${avgLatency}ms | ` +
        `Type: ${isReplica ? "REPLICA" : "PRIMARY"}`,
    );

    if (isReplica) replicaCount += stats.count;
    else primaryCount += stats.count;
  });

  console.log("─".repeat(60));
  console.log(
    `Total: ${results.length} queries | ` +
      `Replica: ${replicaCount} (${((replicaCount / results.length) * 100).toFixed(1)}%) | ` +
      `Primary: ${primaryCount} (${((primaryCount / results.length) * 100).toFixed(1)}%)`,
  );

  // Check if distribution matches expected weights
  console.log("\n🎯 Weight Validation:");
  const expectedReplicaRatio = 100 / (100 + 50); // Based on your 100/50 weights
  const actualReplicaRatio = replicaCount / results.length;
  const deviation = Math.abs(actualReplicaRatio - expectedReplicaRatio) * 100;

  console.log(
    `Expected Replica Ratio: ${(expectedReplicaRatio * 100).toFixed(1)}% | ` +
      `Actual: ${(actualReplicaRatio * 100).toFixed(1)}% | ` +
      `Deviation: ${deviation.toFixed(1)}%`,
  );

  if (deviation > 20) {
    console.log(
      "⚠️  WARNING: Distribution deviates significantly from expected weights!",
    );
    console.log(
      "   This could be due to connection pooling or small sample size.",
    );
    console.log("   Try increasing testIterations for more accurate results.");
  } else {
    console.log("✅ Distribution looks good!");
  }
}

async function checkReplicationLag(): Promise<void> {
  console.log("\n🔄 === REPLICATION LAG CHECK ===\n");

  try {
    // Connect directly to primary to check replication status
    // const primaryDataSource = new DataSource({
    //   type: "postgres",
    //   host: config.host,
    //   port: config.haproxyWritePort, // Goes to primary
    //   username: config.username,
    //   password: config.password,
    //   database: config.database,
    //   logging: false,
    // });

    const primaryDataSource = AppDataSource;

    await primaryDataSource.initialize();

    const result = await primaryDataSource.query(`
      SELECT 
        client_addr,
        state,
        sync_state,
        pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS lag_bytes,
        pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) / 1024 / 1024 AS lag_mb
      FROM pg_stat_replication
    `);

    if (result.length === 0) {
      console.log("⚠️  No replication connections found!");
    } else {
      result.forEach((row: any, idx: number) => {
        console.log(`Replica ${idx + 1}:`);
        console.log(`  Address: ${row.client_addr}`);
        console.log(`  State: ${row.state}`);
        console.log(`  Sync State: ${row.sync_state}`);
        console.log(
          `  Lag: ${row.lag_bytes} bytes (${Number(row.lag_mb).toFixed(2)} MB)`,
        );

        if (Number(row.lag_bytes) / 1024 / 1024 > 1) {
          console.log("  ⚠️  WARNING: Replication lag > 1MB!");
        } else {
          console.log("  ✅ Lag is acceptable");
        }
      });
    }

    await primaryDataSource.destroy();
  } catch (error) {
    console.error(
      "❌ Could not check replication lag:",
      (error as Error).message,
    );
    console.log("   This is OK if you don't have superuser permissions.");
  }
}

// ─────────────────────────────────────────────────────
// Main Execution
// ─────────────────────────────────────────────────────

async function main() {
  console.log("🚀 Starting HAProxy Round-Robin Test\n");
  console.log("Configuration:");
  console.log(`  HAProxy Host: ${config.host}`);
  console.log(`  Write Port: ${config.haproxyWritePort}`);
  console.log(`  Read Port: ${config.haproxyReadPort}`);
  console.log(`  Test Iterations: ${config.testIterations}\n`);

  try {
    // Initialize DataSource
    console.log("🔌 Connecting to database...");
    await AppDataSource.initialize();
    console.log("✅ Connected successfully!\n");

    // Run tests
    await checkReplicationLag();
    const writeSuccess = await testWriteToMaster();
    const readResults = await testReadDistribution();

    // Print statistics
    if (readResults.length > 0) {
      printStatistics(readResults);
    }

    // Summary
    console.log("\n✅ === TEST COMPLETE ===\n");
    console.log("Next steps:");
    console.log("  1. Verify distribution matches your HAProxy weights");
    console.log("  2. Monitor primary server load during peak traffic");
    console.log("  3. Adjust weights if primary is overloaded by reads");
    console.log("  4. Clean up test table: DROP TABLE IF EXISTS haproxy_test;");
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
