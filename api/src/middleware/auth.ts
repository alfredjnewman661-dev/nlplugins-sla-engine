import { Request, Response, NextFunction } from 'express';

export function apiKeyAuth(req: Request, res: Response, next: NextFunction): void {
  const apiKey = req.headers['x-api-key'] || req.query.apiKey;
  const expectedKey = process.env.API_KEY;
  
  // Skip auth if no API key is configured (development mode)
  if (!expectedKey) {
    return next();
  }
  
  if (!apiKey) {
    res.status(401).json({ error: 'API key required' });
    return;
  }
  
  if (apiKey !== expectedKey) {
    res.status(403).json({ error: 'Invalid API key' });
    return;
  }
  
  next();
}

export function adminAuth(req: Request, res: Response, next: NextFunction): void {
  const adminKey = req.headers['x-admin-key'];
  const expectedKey = process.env.ADMIN_KEY;
  
  if (!expectedKey) {
    return next();
  }
  
  if (!adminKey || adminKey !== expectedKey) {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }
  
  next();
}
