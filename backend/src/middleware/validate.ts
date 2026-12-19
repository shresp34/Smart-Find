import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';

type RequestPart = 'body' | 'query' | 'params';

declare global {
  namespace Express {
    interface Request {
      validatedQuery?: unknown;
    }
  }
}

export function validate(schema: ZodTypeAny, part: RequestPart = 'body') {
  return (req: Request, _res: Response, next: NextFunction) => {
    const parsed = schema.parse(req[part]);
    if (part === 'query') {
      // Express 5 exposes req.query as a read-only getter.
      req.validatedQuery = parsed;
    } else {
      (req as unknown as Record<'body' | 'params', unknown>)[part] = parsed;
    }
    next();
  };
}
