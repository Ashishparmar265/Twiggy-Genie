import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  CITY_DEFAULT_COORDS,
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
          cuisines: [r.cuisine],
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
          cuisines: [r.cuisine],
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
      tokenHash: hashToken(demoToken),
      isEval: false,
    },
  });

  // Seed lightweight past delivered order history for demo user (for G2 Preference Memory)
  const existingOrders = await prisma.order.count({
    where: { userId: demoUser.id },
  });
  if (existingOrders === 0) {
    const sampleDish = await prisma.dish.findUnique({
      where: { id: 'D0001' },
      include: { restaurant: true },
    });
    if (sampleDish) {
      const now = new Date();
      await prisma.order.create({
        data: {
          userId: demoUser.id,
          restaurantId: sampleDish.restaurantId,
          confirmationId: crypto.randomUUID(),
          itemsSnapshot: [
            {
              dishId: sampleDish.id,
              dishName: sampleDish.name,
              quantity: 1,
              unitPrice: sampleDish.price,
            },
          ],
          subtotal: sampleDish.price,
          deliveryFee: 30,
          taxes: Math.round(sampleDish.price * 0.05),
          totalAmount:
            sampleDish.price + 30 + Math.round(sampleDish.price * 0.05),
          status: 'DELIVERED',
          etaMins: 22,
          placedAt: new Date(now.getTime() - 86_400_000),
          acceptedAt: new Date(now.getTime() - 86_390_000),
          preparingAt: new Date(now.getTime() - 86_375_000),
          outForDeliveryAt: new Date(now.getTime() - 86_355_000),
          deliveredAt: new Date(now.getTime() - 86_335_000),
          statusUpdatedAt: new Date(now.getTime() - 86_335_000),
        },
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
