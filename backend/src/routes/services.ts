import { Router, Request, Response } from 'express';
import { db } from '../db';
import { lockAndCheckCode } from '../code';
import { round2 } from '../valuation';

export const services = Router();

export const serviceJson = (s: { id: string; code: string | null; name: string; effect: string; rate: number }) => ({
  id: s.id, code: s.code ?? undefined, name: s.name, effect: s.effect, rate: s.rate,
});

async function save(req: Request, res: Response, id?: string) {
  try {
    const { code, name, effect, rate } = req.body ?? {};
    const cleanName = String(name ?? '').trim();
    if (!cleanName) return res.status(400).json({ error: 'Service name is required' });
    if (effect !== 'add' && effect !== 'deduct') return res.status(400).json({ error: 'Choose whether the service is added or deducted' });
    const cleanRate = rate === undefined || rate === null || rate === '' ? 0 : Number(rate);
    if (!Number.isFinite(cleanRate) || cleanRate < 0) return res.status(400).json({ error: 'Rate must be zero or more' });
    const saved = await db.$transaction(async t => {
      if (id) {
        const current = await t.serviceItem.findUnique({ where: { id } });
        if (!current || current.deletedAt) throw Object.assign(new Error('Service not found'), { status: 404 });
      }
      // Services are picked from the same code box as products, so codes must not clash.
      const check = await lockAndCheckCode(t, String(code ?? ''), 'service', id ? { entity: 'service', id } : undefined);
      if (check.invalid) throw Object.assign(new Error('Code must use English letters or numbers; hyphen, underscore, dot and slash are allowed'), { status: 400, code: 'CODE_INVALID' });
      if (check.conflict) throw Object.assign(new Error(`Code is already in use by a ${check.conflict}`), { status: 409, code: 'CODE_EXISTS' });
      const data = { code: check.normalized || null, name: cleanName, effect, rate: round2(cleanRate) };
      return id ? t.serviceItem.update({ where: { id }, data }) : t.serviceItem.create({ data });
    });
    res.status(id ? 200 : 201).json(serviceJson(saved));
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string };
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'Failed to save service', code: err.code });
  }
}

services.get('/', async (_req, res) => {
  res.json((await db.serviceItem.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } })).map(serviceJson));
});
services.post('/', (req, res) => save(req, res));
services.put('/:id', (req, res) => save(req, res, req.params.id));

// Soft delete: old invoices keep their line. The code is released for reuse.
services.delete('/:id', async (req, res) => {
  const done = await db.serviceItem.updateMany({ where: { id: req.params.id, deletedAt: null }, data: { deletedAt: new Date(), code: null } });
  if (!done.count) return res.status(404).json({ error: 'Service not found' });
  res.json({ id: req.params.id });
});
