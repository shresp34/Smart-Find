import { Router } from 'express';
import { authRouter } from './auth.routes.js';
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
