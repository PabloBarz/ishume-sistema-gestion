import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const opcionesComunes = {
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: '-05:00',
};

const optionsFromEnv = env => ({
  host: env.DB_HOST || 'localhost',
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  port: env.DB_PORT || 3306,
  ...opcionesComunes,
});

// ── Aislamiento de pruebas ──────────────────────────────────────────────────────────────────
// Bajo un ejecutor de pruebas, el pool NUNCA usa DB_* (la base del .env). Solo se conecta a una
// base de pruebas declarada explícitamente con TEST_DB_*, cuyo nombre identifique una base de
// pruebas y que no coincida con DB_*. Sin esa configuración, el pool queda bloqueado: toda
// consulta falla con ERR_BD_PRUEBAS_NO_AISLADA sin abrir ninguna conexión.

const RAIZ_PROYECTO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CARPETAS_DE_PRUEBA = ['tests', 'integration-tests'].map(carpeta => path.join(RAIZ_PROYECTO, carpeta) + path.sep);
const ARCHIVO_DE_PRUEBA = /\.test\.[cm]?js$/i;
const NOMBRE_BASE_PRUEBAS = /(^|[_-])(test|tests|prueba|pruebas)($|[_-])/i;

/** true si el proceso corre pruebas: node --test (hijo o en proceso), NODE_ENV=test o un archivo de prueba. */
export function esEntornoDePrueba({ env = process.env, execArgv = process.execArgv, argv = process.argv } = {}) {
  if (env.NODE_TEST_CONTEXT || env.NODE_ENV === 'test') return true;
  if (execArgv.some(argumento => argumento === '--test' || argumento.startsWith('--test-'))) return true;
  if (!argv[1]) return false;
  const archivo = path.resolve(argv[1]);
  return ARCHIVO_DE_PRUEBA.test(archivo) || CARPETAS_DE_PRUEBA.some(carpeta => archivo.startsWith(carpeta));
}

/** Opciones de la base de pruebas explícita, o el motivo por el que no se permite conectar. */
export function configuracionBasePruebas(env = process.env) {
  const nombre = env.TEST_DB_NAME?.trim();
  const usuario = env.TEST_DB_USER?.trim();
  if (!nombre || !usuario) {
    return { motivo: 'no hay una base de pruebas explícita (TEST_DB_HOST, TEST_DB_PORT, TEST_DB_USER, TEST_DB_PASSWORD, TEST_DB_NAME).' };
  }
  if (!NOMBRE_BASE_PRUEBAS.test(nombre)) {
    return { motivo: `TEST_DB_NAME «${nombre}» no identifica una base de pruebas (debe contener «test» o «prueba» como palabra).` };
  }
  const host = env.TEST_DB_HOST?.trim() || 'localhost';
  const port = String(env.TEST_DB_PORT || 3306);
  const mismaBase = env.DB_NAME && nombre.toLowerCase() === String(env.DB_NAME).trim().toLowerCase()
    && host.toLowerCase() === String(env.DB_HOST || 'localhost').trim().toLowerCase()
    && port === String(env.DB_PORT || 3306);
  if (mismaBase) return { motivo: 'TEST_DB_* apunta a la misma base que DB_* (.env).' };
  return { opciones: { host, user: usuario, password: env.TEST_DB_PASSWORD, database: nombre, port, ...opcionesComunes } };
}

/** Pool que rechaza toda operación sin conectarse: así falla una prueba sin base aislada. */
export function crearPoolBloqueado(motivo) {
  const rechazar = async () => {
    throw Object.assign(new Error(`Pruebas sin base de datos aislada: ${motivo} No se envió ninguna consulta.`),
      { code: 'ERR_BD_PRUEBAS_NO_AISLADA' });
  };
  return {
    bloqueadoParaPruebas: true,
    query: rechazar,
    execute: rechazar,
    getConnection: rechazar,
    on() { return this; },
    async end() {},
  };
}

function conZonaHoraria(instance) {
  // Keep the Lima session timezone for each real connection without probing it.
  instance.on('connection', connection => {
    connection.query("SET time_zone = '-05:00'", error => {
      if (error) connection.destroy();
    });
  });
  return instance;
}

/** Creates the lazy mysql2 pool; mysql2 opens sockets only on its first query. */
export function createDatabasePool({ driver = mysql, env = process.env, entornoPrueba = esEntornoDePrueba() } = {}) {
  if (entornoPrueba) {
    const { opciones, motivo } = configuracionBasePruebas(env);
    return opciones ? conZonaHoraria(driver.createPool(opciones)) : crearPoolBloqueado(motivo);
  }
  return conZonaHoraria(driver.createPool(optionsFromEnv(env)));
}

// Importing this singleton configures the driver but never obtains a connection.
// The first application query initializes the underlying pool connection.
export const pool = createDatabasePool();
