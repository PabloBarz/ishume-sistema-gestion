import 'dotenv/config';
import mysql from 'mysql2/promise';

const optionsFromEnv = env => ({
  host: env.DB_HOST || 'localhost',
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  port: env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: '-05:00',
});

/** Creates the lazy mysql2 pool; mysql2 opens sockets only on its first query. */
export function createDatabasePool({ driver = mysql, env = process.env } = {}) {
  const instance = driver.createPool(optionsFromEnv(env));
  // Keep the Lima session timezone for each real connection without probing it.
  instance.on('connection', connection => {
    connection.query("SET time_zone = '-05:00'", error => {
      if (error) connection.destroy();
    });
  });
  return instance;
}

// Importing this singleton configures the driver but never obtains a connection.
// The first application query initializes the underlying pool connection.
export const pool = createDatabasePool();
