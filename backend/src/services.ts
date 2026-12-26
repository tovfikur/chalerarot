import type { TxClient } from './routes/transactions';
import { round2 } from './valuation';

export type ServiceLine = { serviceId: string; name: string; effect: string; qty: number; rate: number; amount: number };

/**
 * Validates the service lines of an invoice. Services never touch stock: they
 * only raise ('add') or lower ('deduct') the invoice total by qty * rate.
 * `keepIds` are services already on an invoice being edited; those stay usable
 * after the service itself was deleted.
 */
export async function resolveServiceLines(t: TxClient, raw: unknown, keepIds: string[] = []): Promise<{ lines: ServiceLine[]; net: number }> {
  if (!Array.isArray(raw)) return { lines: [], net: 0 };
  const lines: ServiceLine[] = [];
  for (const row of raw) {
    const service = await t.serviceItem.findUnique({ where: { id: String(row?.serviceId ?? '') } });
    if (!service || (service.deletedAt && !keepIds.includes(service.id))) throw Object.assign(new Error('Service not found'), { status: 400 });
    const qty = Number(row.qty), rate = Number(row.rate);
    if (!Number.isFinite(qty) || !(qty > 0) || !Number.isFinite(rate) || !(rate > 0)) {
      throw Object.assign(new Error(`Enter a valid quantity and rate for ${service.name}.`), { status: 400 });
    }
    lines.push({ serviceId: service.id, name: service.name, effect: service.effect, qty, rate, amount: round2(qty * rate) * (service.effect === 'deduct' ? -1 : 1) });
  }
  return { lines, net: round2(lines.reduce((sum, line) => sum + line.amount, 0)) };
}

/** Deductions may not push the invoice below zero. */
export function assertServiceTotal(net: number, totalBeforeFloor: number) {
  if (net < 0 && totalBeforeFloor < -0.009) throw Object.assign(new Error('Service deductions cannot be more than the invoice total.'), { status: 400, code: 'SERVICE_EXCEEDS_TOTAL' });
}

export const serviceLineSelect = { serviceId: true, name: true, effect: true, qty: true, rate: true, amount: true, service: { select: { code: true } } } as const;

export const serviceLineJson = (row: ServiceLine & { service?: { code: string | null } }) => ({
  serviceId: row.serviceId, code: row.service?.code ?? undefined, name: row.name, effect: row.effect, qty: row.qty, rate: row.rate, amount: row.amount,
});
