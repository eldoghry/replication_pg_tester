import "reflect-metadata";
import {
  CreateDateColumn,
  DataSource,
  Entity,
  Column,
  PrimaryGeneratedColumn,
} from "typeorm";

import * as dotenv from "dotenv";

dotenv.config();

@Entity()
export class HaproxyTest {
  @PrimaryGeneratedColumn({ type: "int" })
  id!: number;

  @Column({ type: "int" })
  test_value!: number;

  @CreateDateColumn({ type: "timestamp" })
  created_at!: Date;
}

// ─────────────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────────────
export const config = {
  host: process.env.DATABASE_HOST,
  username: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASS,
  database: process.env.DATABASE_NAME,

  // HAProxy ports
  haproxyWritePort: Number(process.env.DATABASE_WRITE_PORT),
  haproxyReadPort: Number(process.env.DATABASE_READ_PORT),

  // Test settings
  testIterations: 200,
  delayBetweenQueries: 1000, // ms
};

// ─────────────────────────────────────────────────────
// DataSource Configuration
// ─────────────────────────────────────────────────────
export const AppDataSource = new DataSource({
  type: "postgres",
  replication: {
    defaultMode: "slave", // ✅ ensures reads go to slaves by default
    master: {
      host: config.host,
      port: config.haproxyWritePort,
      username: config.username,
      password: config.password,
      database: config.database,
    },
    slaves: [
      {
        host: config.host,
        port: config.haproxyReadPort,
        username: config.username,
        password: config.password,
        database: config.database,
      },
    ],
  },
  extra: {
    max: 20, // ✅ allows multiple connections → HAProxy distributes them
    min: 10, // ✅ pre-warms at least 2 connections on startup
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  },
  entities: [HaproxyTest],
  synchronize: false,
  logging: false,
});

export const delay = async (ms: number): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, ms));
};

export const divider = (symbol = "#") => console.log(symbol.repeat(50));
