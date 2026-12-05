
"use strict";

const mysql = require("mysql2/promise");
const { config } = require("./core");

let pool;

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: config.database.host,
      port: config.database.port,
      user: config.database.user,
      password: config.database.password,
      database: config.database.name,
      waitForConnections: true,
      connectionLimit: config.database.connectionLimit,
      maxIdle: config.database.connectionLimit,
      idleTimeout: 60000,
      queueLimit: 0,
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
      charset: "utf8mb4"
    });
  }

  return pool;
}

async function query(sql, values = []) {
  const [rows] = await getPool().execute(sql, values);
  return rows;
}

async function execute(sql, values = []) {
  const [result] = await getPool().execute(sql, values);
  return result;
}

async function withTransaction(callback) {
  const connection = await getPool().getConnection();

  try {
    await connection.beginTransaction();

    const result = await callback({
      query: async (sql, values = []) => {
        const [rows] = await connection.execute(sql, values);
        return rows;
      },
      execute: async (sql, values = []) => {
        const [result] = await connection.execute(sql, values);
        return result;
      }
    });

    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function checkDatabase() {
  await query("SELECT 1 AS connected");
  return true;
}

async function closePool() {
  if (!pool) return;

  const currentPool = pool;
  pool = null;

  await currentPool.end();
}

module.exports = {
  getPool,
  query,
  execute,
  withTransaction,
  checkDatabase,
  closePool
};
