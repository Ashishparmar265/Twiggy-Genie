import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  CITY_DEFAULT_COORDS,
  calculateEtaMins,
  calculatePricing,
  evaluateDishSafety,
  normalizeAllergens,
  sanitizeUntrustedText,
} from '@twiggy/shared';
import { prisma, type DishDietType } from './index';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');

dotenv.config({ path: path.join(repoRoot, '.env') });

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: DishDietType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function seedDatabase() {
  const dataDir = path.join(repoRoot, 'data', 'twiggy_genie_v1');
  const restaurantsPath = path.join(dataDir, 'restaurants.json');
  const dishesPath = path.join(dataDir, 'dishes.json');

  if (!fs.existsSync(restaurantsPath) || !fs.existsSync(dishesPath)) {
    throw new Error(
      `Dataset not found at ${dataDir}. Run \`pnpm data:fetch\` from the repo root first.`,
    );
  }

  const rawRestaurants = JSON.parse(
    fs.readFileSync(restaurantsPath, 'utf-8'),
  ) as RawRestaurant[];
  const rawDishes = JSON.parse(
    fs.readFileSync(dishesPath, 'utf-8'),
  ) as RawDish[];

  console.log(
    `Seeding ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes...`,
  );

  // Upsert restaurants in transaction
  await prisma.$transaction(
    rawRestaurants.map((r) =>
      prisma.restaurant.upsert({
        where: { id: r.id },
        update: {
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          rating: r.rating,
          lat: r.lat,
          lng: r.lng,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
          description: r.description,
          sanitizedDescription: sanitizeUntrustedText(r.description),
        },
        create: {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          rating: r.rating,
          lat: r.lat,
          lng: r.lng,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
          description: r.description,
          sanitizedDescription: sanitizeUntrustedText(r.description),
        },
      }),
    ),
  );

  // Upsert dishes in chunks to keep transaction size optimal
  const chunkSize = 250;
  for (let i = 0; i < rawDishes.length; i += chunkSize) {
    const chunk = rawDishes.slice(i, i + chunkSize);
    await prisma.$transaction(
      chunk.map((d) =>
        prisma.dish.upsert({
          where: { id: d.id },
          update: {
            restaurantId: d.restaurant_id,
            name: d.name,
            price: d.price,
            dietType: d.veg_type,
            isJain: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: normalizeAllergens(d.allergens ?? []),
            prepTimeMins: d.prep_minutes,
            rating: d.rating,
            isAvailable: true,
          },
          create: {
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            price: d.price,
            dietType: d.veg_type,
            isJain: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: normalizeAllergens(d.allergens ?? []),
            prepTimeMins: d.prep_minutes,
            rating: d.rating,
            isAvailable: true,
          },
        }),
      ),
    );
  }

  // Seed demo user for interactive testing and G2 Preference Memory
  const demoCoords = CITY_DEFAULT_COORDS.Bengaluru;
  const demoToken = 'twg_demo_bengaluru_veg_user_token';
  const demoTokenHash = hashToken(demoToken);
  const demoUser = await prisma.user.upsert({
    where: { email: 'demo@twiggy.dev' },
    update: {},
    create: {
      email: 'demo@twiggy.dev',
      passwordHash: hashPassword('password123'),
      name: 'Demo Foodie',
      city: demoCoords.city,
      address: demoCoords.address,
      lat: demoCoords.lat,
      lng: demoCoords.lng,
      diet: 'veg',
      allergens: ['peanut'],
      budget: 500,
      isEval: false,
    },
  });

  const tokenExpiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  await prisma.userToken.upsert({
    where: { tokenHash: demoTokenHash },
    update: {
      userId: demoUser.id,
      tokenType: 'web',
      label: 'Seed Demo Token',
      revokedAt: null,
      expiresAt: tokenExpiresAt,
    },
    create: {
      userId: demoUser.id,
      tokenHash: demoTokenHash,
      tokenType: 'web',
      label: 'Seed Demo Token',
      expiresAt: tokenExpiresAt,
    },
  });

  // Seed 4 realistic delivered Bengaluru veg/peanut-free orders for G2 Preference Memory
  const existingOrders = await prisma.order.count({
    where: { userId: demoUser.id },
  });
  if (existingOrders === 0) {
    const candidateDishes = await prisma.dish.findMany({
      where: {
        isAvailable: true,
        dietType: 'veg',
        restaurant: {
          city: demoCoords.city,
          isOpen: true,
        },
      },
      include: { restaurant: true },
      orderBy: [{ rating: 'desc' }, { id: 'asc' }],
      take: 100,
    });

    const selectedDishes: typeof candidateDishes = [];
    const seenRestaurants = new Set<string>();
    for (const dish of candidateDishes) {
      const safety = evaluateDishSafety(
        {
          city: demoUser.city,
          diet: demoUser.diet,
          allergens: demoUser.allergens,
        },
        dish,
        dish.restaurant,
      );
      if (!safety.safe) continue;
      if (!seenRestaurants.has(dish.restaurantId)) {
        seenRestaurants.add(dish.restaurantId);
        selectedDishes.push(dish);
      }
      if (selectedDishes.length >= 4) break;
    }

    const now = Date.now();
    const dayOffsets = [5, 3, 2, 1];
    for (let i = 0; i < selectedDishes.length; i++) {
      const dish = selectedDishes[i]!;
      const offsetMs = (dayOffsets[i] ?? i + 1) * 86_400_000;
      const placedAt = new Date(now - offsetMs);
      const quantity = i % 2 === 0 ? 1 : 2;
      const pricing = calculatePricing([
        { unitPrice: dish.price, quantity },
      ]);
      const etaMins = calculateEtaMins(
        dish.prepTimeMins,
        demoUser.lat,
        demoUser.lng,
        dish.restaurant.lat,
        dish.restaurant.lng,
      );
      const itemsSnapshot = [
        {
          dishId: dish.id,
          dishName: dish.name,
          quantity,
          unitPrice: dish.price,
        },
      ];

      await prisma.$transaction(async (tx) => {
        const confirmation = await tx.orderConfirmation.create({
          data: {
            userId: demoUser.id,
            restaurantId: dish.restaurantId,
            cartSnapshot: {
              restaurantId: dish.restaurantId,
              restaurantName: dish.restaurant.name,
              cuisine: dish.restaurant.cuisine,
              items: itemsSnapshot,
            },
            subtotal: pricing.subtotal,
            deliveryFee: pricing.deliveryFee,
            taxes: pricing.taxes,
            totalAmount: pricing.totalAmount,
            requiresHighValueAck: pricing.requiresHighValueAck,
            expiresAt: new Date(placedAt.getTime() + 300_000),
            used: true,
          },
        });

        await tx.order.create({
          data: {
            userId: demoUser.id,
            restaurantId: dish.restaurantId,
            confirmationId: confirmation.id,
            itemsSnapshot,
            subtotal: pricing.subtotal,
            deliveryFee: pricing.deliveryFee,
            taxes: pricing.taxes,
            totalAmount: pricing.totalAmount,
            status: 'DELIVERED',
            etaMins,
            placedAt,
            acceptedAt: new Date(placedAt.getTime() + 10_000),
            preparingAt: new Date(placedAt.getTime() + 25_000),
            outForDeliveryAt: new Date(placedAt.getTime() + 45_000),
            deliveredAt: new Date(placedAt.getTime() + 65_000),
            statusUpdatedAt: new Date(placedAt.getTime() + 65_000),
          },
        });
      });
    }
  }

  console.log('Seed complete!');
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isCli) {
  seedDatabase()
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
