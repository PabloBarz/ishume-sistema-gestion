import { Router } from 'express';
import { dashboardController } from '../controllers/dashboardController.js';
import { requireAuthentication, requirePermission } from '../services/authRuntime.js';

// Solo lectura: el Dashboard no registra ni modifica información operativa.
const router = Router();

router.get('/resumen', requireAuthentication, requirePermission('dashboard.consultar'), dashboardController.resumen);

export default router;
