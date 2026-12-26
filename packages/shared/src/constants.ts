export const SUPPORTED_CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;

export type SupportedCity = (typeof SUPPORTED_CITIES)[number];

export interface CityDefaultCoords {
  city: SupportedCity;
  address: string;
  lat: number;
  lng: number;
}

export const CITY_DEFAULT_COORDS: Record<SupportedCity, CityDefaultCoords> = {
  Bengaluru: {
    city: 'Bengaluru',
    address: 'MG Road, Central Bengaluru',
    lat: 12.96801,
    lng: 77.5871,
  },
  Mumbai: {
    city: 'Mumbai',
    address: 'Dadar West, Central Mumbai',
    lat: 19.05897,
    lng: 72.87822,
  },
  Delhi: {
    city: 'Delhi',
    address: 'Connaught Place, New Delhi',
    lat: 28.62248,
    lng: 77.21457,
  },
  Hyderabad: {
    city: 'Hyderabad',
    address: 'Banjara Hills, Hyderabad',
    lat: 17.38923,
    lng: 78.48036,
  },
  Pune: {
    city: 'Pune',
    address: 'Shivajinagar, Central Pune',
    lat: 18.51159,
    lng: 73.87447,
  },
  Chennai: {
    city: 'Chennai',
    address: 'T. Nagar, Central Chennai',
    lat: 13.06893,
    lng: 80.27467,
  },
};

export const CITY_ALIASES: Record<string, SupportedCity> = {
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  blr: 'Bengaluru',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  bom: 'Mumbai',
  delhi: 'Delhi',
  'new delhi': 'Delhi',
  del: 'Delhi',
  hyderabad: 'Hyderabad',
  hyd: 'Hyderabad',
  pune: 'Pune',
  poona: 'Pune',
  pnq: 'Pune',
  chennai: 'Chennai',
  madras: 'Chennai',
  maa: 'Chennai',
};

export const DIET_TYPES = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type UserDiet = (typeof DIET_TYPES)[number];

/**
 * Spellings clients send for each diet, keyed after lower-casing and turning
 * "_" / "-" into spaces. "vegan" is deliberately absent: mapping it to veg would
 * silently allow dairy, so it is rejected instead.
 */
export const DIET_ALIASES: Record<string, UserDiet> = {
  veg: 'veg',
  vegetarian: 'veg',
  veggie: 'veg',
  'pure veg': 'veg',
  pureveg: 'veg',
  jain: 'jain',
  'jain veg': 'jain',
  'jain vegetarian': 'jain',
  eggetarian: 'eggetarian',
  eggitarian: 'eggetarian',
  egg: 'eggetarian',
  'egg veg': 'eggetarian',
  'ovo vegetarian': 'eggetarian',
  nonveg: 'nonveg',
  'non veg': 'nonveg',
  'non vegetarian': 'nonveg',
  nonvegetarian: 'nonveg',
};

export const DISH_DIET_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type DishDietType = (typeof DISH_DIET_TYPES)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CANCELLABLE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'PLACED',
  'ACCEPTED',
]);

export const CANONICAL_ALLERGENS = [
  'gluten',
  'tree_nut',
  'peanut',
  'soy',
  'dairy',
  'egg',
  'shellfish',
] as const;
export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

export const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  mungfali: 'peanut',
  moongfali: 'peanut',
  moongphali: 'peanut',
  singdana: 'peanut',
  tree_nut: 'tree_nut',
  tree_nuts: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  'tree-nut': 'tree_nut',
  'tree-nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  kaju: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  badam: 'tree_nut',
  badaam: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  akhrot: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
  pista: 'tree_nut',
  hazelnut: 'tree_nut',
  hazelnuts: 'tree_nut',
  shellfish: 'shellfish',
  shellfishes: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  jhinga: 'shellfish',
  jheenga: 'shellfish',
  chingri: 'shellfish',
  kolambi: 'shellfish',
  shrimp: 'shellfish',
  shrimps: 'shellfish',
  crab: 'shellfish',
  crabs: 'shellfish',
  kekda: 'shellfish',
  lobster: 'shellfish',
  crustacean: 'shellfish',
  crustaceans: 'shellfish',
  gluten: 'gluten',
  wheat: 'gluten',
  gehun: 'gluten',
  gehu: 'gluten',
  atta: 'gluten',
  maida: 'gluten',
  suji: 'gluten',
  sooji: 'gluten',
  barley: 'gluten',
  rye: 'gluten',
  dairy: 'dairy',
  milk: 'dairy',
  doodh: 'dairy',
  dudh: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  makkhan: 'dairy',
  makhan: 'dairy',
  ghee: 'dairy',
  curd: 'dairy',
  dahi: 'dairy',
  yogurt: 'dairy',
  cream: 'dairy',
  malai: 'dairy',
  khoya: 'dairy',
  mawa: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',
  ande: 'egg',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  soyabean: 'soy',
  'soy sauce': 'soy',
};

export const CUISINE_SYNONYMS: Record<string, string> = {
  dessert: 'Desserts',
  desserts: 'Desserts',
  sweet: 'Desserts',
  sweets: 'Desserts',
  mithai: 'Desserts',
  meetha: 'Desserts',
  meethai: 'Desserts',
  'south indian': 'South Indian',
  'north indian': 'North Indian',
  chinese: 'Chinese',
  noodles: 'Chinese',
  manchurian: 'Chinese',
  chowmein: 'Chinese',
  biryani: 'Biryani',
  pulao: 'Biryani',
  'street food': 'Street Food',
  chaat: 'Street Food',
  snacks: 'Street Food',
  healthy: 'Healthy',
  salad: 'Healthy',
  seafood: 'Seafood',
  machli: 'Seafood',
};

export const PRICING_CONSTANTS = {
  // Menu prices in the dataset are treated as final, GST-inclusive prices with free
  // delivery, so a user's "under ₹300" maps directly to the order total. The
  // delivery_fee / taxes fields are kept (always 0) for schema stability.
  FLAT_DELIVERY_FEE: 0,
  TAX_RATE: 0,
  HIGH_VALUE_THRESHOLD: 2000,
  CONFIRMATION_TTL_MS: 5 * 60 * 1000,
} as const;

export const ORDER_SIMULATOR_STAGE_DELAYS_MS: Partial<Record<OrderStatus, number>> = {
  PLACED: 10_000,
  ACCEPTED: 15_000,
  PREPARING: 20_000,
  OUT_FOR_DELIVERY: 20_000,
};

export const NEXT_ORDER_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};
