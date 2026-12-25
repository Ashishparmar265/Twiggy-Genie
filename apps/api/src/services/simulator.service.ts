import { prisma, type OrderStatus } from '@twiggy/db';
import {
  calculateRemainingEtaMins,
  NEXT_ORDER_STATUS,
  ORDER_SIMULATOR_STAGE_DELAYS_MS,
} from '@twiggy/shared';
import { emitGroupEvent, emitUserEvent } from '../lib/events';

const ACTIVE_STATUSES: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
];

export function timestampPatchForStatus(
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

export function computeNextSimulatorTransition(
  status: OrderStatus,
  statusUpdatedAt: Date,
  now = new Date(),
): {
  nextStatus: OrderStatus;
  delayMs: number;
  timestampPatch: Record<string, Date>;
} | null {
  const delayMs = ORDER_SIMULATOR_STAGE_DELAYS_MS[status];
  const nextStatus = NEXT_ORDER_STATUS[status];
  if (!delayMs || !nextStatus) return null;

  const elapsedMs = now.getTime() - statusUpdatedAt.getTime();
  if (elapsedMs < delayMs) return null;

  return {
    nextStatus,
    delayMs,
    timestampPatch: timestampPatchForStatus(nextStatus, now),
  };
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
    const transition = computeNextSimulatorTransition(
      order.status,
      order.statusUpdatedAt,
      now,
    );
    if (!transition) continue;

    // Atomic conditional update ensures cancel_order cannot race with simulator transitions.
    const updated = await prisma.order.updateMany({
      where: {
        id: order.id,
        status: order.status,
      },
      data: {
        status: transition.nextStatus,
        statusUpdatedAt: now,
        ...transition.timestampPatch,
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
          groupOrder: {
            select: { id: true },
          },
        },
      });
      if (fullOrder) {
        const orderPayload = {
          orderId: fullOrder.id,
          order_id: fullOrder.id,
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
        };
        emitUserEvent(order.userId, 'order.updated', orderPayload);
        if (fullOrder.groupOrder?.id) {
          emitGroupEvent(
            fullOrder.groupOrder.id,
            'order.updated',
            orderPayload,
          );
        }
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
