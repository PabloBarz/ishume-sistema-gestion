import 'dotenv/config';
import './config/db.js';
import express from 'express';
import cookieParser from 'cookie-parser';
import authRouter from './routes/authRouter.js';
import userAdministrationRouter from './routes/userAdministrationRouter.js';
import categoriaRouter from './routes/categoriaRouter.js';
import disenioRouter from './routes/disenioRouter.js';
import modeloRouter from './routes/modeloRouter.js';
import contratoRouter from './routes/contratoRouter.js';
import proveedorRouter from './routes/proveedorRouter.js';
import compraMasivaRouter from './routes/compraMasivaRouter.js';
import pagosRouter from './routes/pagosRouter.js';
import recepcionesRouter from './routes/recepcionesRouter.js';
import colegioComprasRouter from './routes/colegioComprasRouter.js';
import catalogoIntegracionRouter from './routes/catalogoIntegracionRouter.js';
import kardexRouter from './routes/kardexRouter.js';
import dashboardRouter from './routes/dashboardRouter.js';
import distribucionRouter from './routes/distribucionRouter.js';
import preparacionRouter from './routes/preparacionRouter.js';
import embalajeRouter from './routes/embalajeRouter.js';
import despachoRouter from './routes/despachoRouter.js';
import seguimientoRouter from './routes/seguimientoRouter.js';
import cajasRouter from './routes/cajasRouter.js';
import auditoriaRouter from './routes/auditoriaRouter.js';
import { cajasController } from './controllers/cajasController.js';
import { verificarAppPublicUrl } from './config/appPublicUrl.js';
import { createModelImageStaticMiddleware } from './services/modelImageService.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const currentDirectory = dirname(fileURLToPath(import.meta.url));
const publicDirectory = resolve(currentDirectory, '../public');
const PORT = process.env.PORT || 3000;

app.use('/uploads/modelos', createModelImageStaticMiddleware());
app.use(express.static(publicDirectory));
app.use(express.json());
app.use(cookieParser());

app.use('/api/auth', authRouter);
app.use('/api/usuarios', userAdministrationRouter);
app.use('/api/categorias', categoriaRouter);
app.use('/api/disenios', disenioRouter);
app.use('/api/modelos', modeloRouter);
app.use('/api/contratos', contratoRouter);
app.use('/api/proveedores', proveedorRouter);
app.use('/api/compras-masivas', compraMasivaRouter);
app.use('/api/pagos', pagosRouter);
app.use('/api/recepciones', recepcionesRouter);
app.use('/api/colegios-compras', colegioComprasRouter);
app.use('/api/integracion/catalogo', catalogoIntegracionRouter);
app.use('/api/kardex', kardexRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/distribuciones', distribucionRouter);
app.use('/api/preparaciones', preparacionRouter);
app.use('/api/embalajes', embalajeRouter);
app.use('/api/despachos', despachoRouter);
app.use('/api/seguimientos', seguimientoRouter);
app.use('/api/cajas', cajasRouter);
app.use('/api/auditoria', auditoriaRouter);

// Destino de los QR de cajas: redirige a la vista protegida de la SPA sin exponer datos.
app.get('/cajas/:codigo', cajasController.redirigir);

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Ruta de API no encontrada.' });
});

app.use((req, res) => {
  res.status(404).send('Página no encontrada.');
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  console.error(error);
  res.status(error.status || 500).json({ error: 'Error interno del servidor.' });
});

verificarAppPublicUrl();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`ISHUME está disponible en http://localhost:${PORT}`);
});
