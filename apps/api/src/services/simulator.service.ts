import { prisma, type OrderStatus } from '@twiggy/db';
import {
  calculateRemainingEtaMins,
  NEXT_ORDER_STATUS,
  ORDER_SIMULATOR_STAGE_DELAYS_MS,
} from '@twiggy/shared';
import { emitUserEvent } from '../lib/events';

const ACTIVE_STATUSES: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
];

function timestampPatchForStatus(
  nextStatus: OrderStatus,
  now: Date,
): Record<string, Date> {
  switch (nextStatus) {
    case 'ACCEPTED':
      return { acceptedAt: now };
    case 'PREPARING':
      return { preparingAt: now };
    case 'OUT_FOR_DELIVERY':
      return { outForDeliveryAt: now };
    case 'DELIVERED':
      return { deliveredAt: now };
    default:
      return {};
  }
}

export async function advanceDueOrders(now = new Date()): Promise<number> {
  const activeOrders = await prisma.order.findMany({
    where: {
      status: { in: ACTIVE_STATUSES },
    },
    select: {
      id: true,
      userId: true,
      status: true,
      statusUpdatedAt: true,
    },
  });

  let transitioned = 0;

  for (const order of activeOrders) {
    const delayMs = ORDER_SIMULATOR_STAGE_DELAYS_MS[order.status];
    const nextStatus = NEXT_ORDER_STATUS[order.status];
    if (!delayMs || !nextStatus) continue;

    const elapsedMs = now.getTime() - order.statusUpdatedAt.getTime();
    if (elapsedMs < delayMs) continue;

    // Atomic conditional update ensures cancel_order cannot race with simulator transitions.
    const updated = await prisma.order.updateMany({
      where: {
        id: order.id,
        status: order.status,
      },
      data: {
        status: nextStatus,
        statusUpdatedAt: now,
        ...timestampPatchForStatus(nextStatus, now),
      },
    });

    if (updated.count === 1) {
      transitioned += 1;
      const fullOrder = await prisma.order.findUnique({
        where: { id: order.id },
        include: {
          restaurant: {
            select: { id: true, name: true, city: true, cuisine: true },
          },
        },
      });
      if (fullOrder) {
        emitUserEvent(order.userId, 'order.updated', {
          orderId: fullOrder.id,
          status: fullOrder.status,
          etaMins: fullOrder.etaMins,
          remainingEtaMins: calculateRemainingEtaMins(
            fullOrder.status,
            fullOrder.etaMins,
          ),
          totalAmount: fullOrder.totalAmount,
          restaurant: fullOrder.restaurant,
          items: fullOrder.itemsSnapshot,
          timeline: {
            placedAt: fullOrder.placedAt,
            acceptedAt: fullOrder.acceptedAt,
            preparingAt: fullOrder.preparingAt,
            outForDeliveryAt: fullOrder.outForDeliveryAt,
            deliveredAt: fullOrder.deliveredAt,
            cancelledAt: fullOrder.cancelledAt,
          },
        });
      }
    }
  }

  return transitioned;
}

export function startOrderSimulator(pollIntervalMs = 2000): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await advanceDueOrders();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("Can't reach database server")) {
        console.warn('[OrderSimulator] Waiting for PostgreSQL connection...');
      } else {
        console.error('[OrderSimulator] Tick failed:', err);
      }
    } finally {
      running = false;
    }
  }, pollIntervalMs);

  timer.unref?.();

  return () => clearInterval(timer);
}
