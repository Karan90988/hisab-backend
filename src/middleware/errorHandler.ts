import { Request, Response, NextFunction } from 'express';

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction
): void {
  console.error(err.stack);
  const status = (err as unknown as { status?: number }).status ?? 500;
  res.status(status).json({ error: err.message || 'Internal server error' });
}
