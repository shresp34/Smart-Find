import { Router } from 'express';
import { adminRouter } from './admin.routes.js';
import { authRouter } from './auth.routes.js';
import { claimRouter } from './claim.routes.js';
import { handoverRouter } from './handover.routes.js';
import { healthRouter } from './health.routes.js';
import { matchingRouter } from './matching.routes.js';
import { notificationRouter } from './notification.routes.js';
import { reportRouter } from './report.routes.js';

export const v1Router = Router();

v1Router.use(healthRouter);
v1Router.use(authRouter);
v1Router.use(reportRouter);
v1Router.use(matchingRouter);
v1Router.use(notificationRouter);
v1Router.use('/claims', claimRouter);
v1Router.use('/handovers', handoverRouter);
v1Router.use('/admin', adminRouter);
