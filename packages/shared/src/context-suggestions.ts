export const TIME_SLOTS = [
  'breakfast',
  'lunch',
  'evening_snack',
  'dinner',
  'late_night',
] as const;

export type TimeSlot = (typeof TIME_SLOTS)[number];

export const WEATHER_CONDITIONS = [
  'rainy',
  'hot',
  'cold',
  'pleasant',
] as const;

export type WeatherCondition = (typeof WEATHER_CONDITIONS)[number];

export interface IstTimeContext {
  timeSlot: TimeSlot;
  hourIST: number;
  localTimeIST: string;
  label: string;
  labelHinglish: string;
}

export function getIstTimeContext(
  now = new Date(),
  override?: TimeSlot,
): IstTimeContext {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '12';
  const minStr = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const parsedHour = Number.parseInt(hourStr, 10);
  const parsedMin = Number.parseInt(minStr, 10);
  const hourIST = Number.isFinite(parsedHour) ? parsedHour % 24 : 12;
  const minIST = Number.isFinite(parsedMin) ? parsedMin % 60 : 0;
  const totalMinutesIST = hourIST * 60 + minIST;

  let timeSlot: TimeSlot;
  if (override) {
    timeSlot = override;
  } else if (totalMinutesIST >= 6 * 60 && totalMinutesIST < 11 * 60) {
    timeSlot = 'breakfast';
  } else if (totalMinutesIST >= 11 * 60 && totalMinutesIST < 15 * 60 + 30) {
    timeSlot = 'lunch';
  } else if (totalMinutesIST >= 15 * 60 + 30 && totalMinutesIST < 19 * 60) {
    timeSlot = 'evening_snack';
  } else if (totalMinutesIST >= 19 * 60 && totalMinutesIST < 23 * 60) {
    timeSlot = 'dinner';
  } else {
    timeSlot = 'late_night';
  }

  const labels: Record<TimeSlot, { en: string; hi: string }> = {
    breakfast: { en: 'Morning Breakfast', hi: 'Subah ka Nashta' },
    lunch: { en: 'Afternoon Lunch', hi: 'Dopahar ka Lunch' },
    evening_snack: { en: 'Evening Snacks', hi: 'Shaam ki Cravings' },
    dinner: { en: 'Dinner Time', hi: 'Raat ka Dinner' },
    late_night: { en: 'Late Night Bites', hi: 'Late Night Bhookh' },
  };

  return {
    timeSlot,
    hourIST,
    localTimeIST: `${hourStr}:${minStr} IST`,
    label: labels[timeSlot].en,
    labelHinglish: labels[timeSlot].hi,
  };
}

export function classifyWeatherCondition(params: {
  tempC: number;
  precipitationMm?: number;
  rainMm?: number;
  weatherCode?: number;
}): WeatherCondition {
  const rain = Math.max(params.rainMm ?? 0, params.precipitationMm ?? 0);
  const code = params.weatherCode ?? 0;
  const isWmoRain =
    (code >= 51 && code <= 67) ||
    (code >= 80 && code <= 82) ||
    (code >= 95 && code <= 99);

  if (rain > 0 || isWmoRain) return 'rainy';
  if (params.tempC >= 32) return 'hot';
  if (params.tempC <= 20) return 'cold';
  return 'pleasant';
}

export interface ContextDishCandidate {
  dishName: string;
  restaurantCuisine: string;
  price: number;
  spiceLevel: number;
  prepTimeMins: number;
  rating: number;
  etaMins: number;
  isHistoryFavorite?: boolean;
}

export interface ContextScoreResult {
  score: number;
  reason: string;
  reasonHinglish: string;
}

const TIME_AFFINITY_KEYWORDS: Record<TimeSlot, string[]> = {
  breakfast: ['idli', 'dosa', 'upma', 'vada', 'paratha', 'sprouts', 'lemon rice'],
  lunch: ['thali', 'biryani', 'dal', 'paneer', 'bowl', 'chicken', 'jeera rice', 'khichdi'],
  evening_snack: ['vada pav', 'pav bhaji', 'pani puri', 'dabeli', 'bhel', 'roll', 'medu vada', 'gulab jamun', 'brownie'],
  dinner: ['biryani', 'butter chicken', 'kadai', 'dal makhani', 'rogan josh', 'noodles', 'manchurian', 'chilli', 'fried rice', 'thali', 'prawn', 'crab', 'fish'],
  late_night: ['roll', 'fried rice', 'biryani', 'brownie', 'gulab jamun', 'noodles', 'pav bhaji'],
};

const WEATHER_AFFINITY_KEYWORDS: Record<WeatherCondition, string[]> = {
  rainy: ['vada pav', 'pav bhaji', 'medu vada', 'chilli', 'manchurian', 'noodles', 'khichdi', 'gulab jamun', 'masala dosa', 'roll'],
  hot: ['custard', 'rasmalai', 'salad', 'sprouts', 'lemon rice', 'idli', 'pani puri', 'bhel', 'thali'],
  cold: ['butter chicken', 'rogan josh', 'dal makhani', 'paneer butter masala', 'paratha', 'biryani', 'gulab jamun', 'chilli', 'manchurian'],
  pleasant: ['dosa', 'biryani', 'paneer', 'pav bhaji', 'roll', 'brownie', 'thali'],
};

export function scoreDishForContext(params: {
  dish: ContextDishCandidate;
  timeSlot: TimeSlot;
  weatherCondition: WeatherCondition;
  userBudget: number;
}): ContextScoreResult {
  const { dish, timeSlot, weatherCondition, userBudget } = params;
  const nameLower = dish.dishName.toLowerCase();
  const cuisineLower = dish.restaurantCuisine.toLowerCase();

  let score = dish.rating * 4;
  let timeReasonEn = '';
  let timeReasonHi = '';
  let weatherReasonEn = '';
  let weatherReasonHi = '';

  const timeMatches = TIME_AFFINITY_KEYWORDS[timeSlot].some((kw) =>
    nameLower.includes(kw),
  );
  if (timeMatches) {
    score += 18;
    const map: Record<TimeSlot, [string, string]> = {
      breakfast: ['Morning favorite', 'Subah ke liye perfect'],
      lunch: ['Hearty lunch pick', 'Dopahar ke liye badiya meal'],
      evening_snack: ['Great evening bite', 'Shaam ki chai-snack vibe'],
      dinner: ['Solid dinner choice', 'Raat ke dinner ke liye top pick'],
      late_night: ['Fast late-night bite', 'Late-night cravings fix'],
    };
    [timeReasonEn, timeReasonHi] = map[timeSlot];
  } else if (timeSlot === 'late_night' && dish.prepTimeMins <= 18) {
    score += 12;
    timeReasonEn = 'Quick prep late-night option';
    timeReasonHi = 'Jaldi banne wala late-night option';
  }

  const weatherMatches = WEATHER_AFFINITY_KEYWORDS[weatherCondition].some((kw) =>
    nameLower.includes(kw),
  );
  if (weatherMatches) {
    score += 20;
    const map: Record<WeatherCondition, [string, string]> = {
      rainy: ['Crispy & warm for rain', 'Barish mein garma-garam maza'],
      hot: ['Light & cooling in heat', 'Garmi mein halka aur fresh'],
      cold: ['Rich & warming in chill', 'Thand mein garma-garam comfort'],
      pleasant: ['Popular pick today', 'Aaj ke mausam ke liye badiya'],
    };
    [weatherReasonEn, weatherReasonHi] = map[weatherCondition];
  }

  if (weatherCondition === 'hot' && dish.spiceLevel >= 4 && !cuisineLower.includes('salad')) {
    score -= 6;
  }
  if ((weatherCondition === 'rainy' || weatherCondition === 'cold') && dish.spiceLevel >= 2) {
    score += 4;
  }
  if (weatherCondition === 'rainy' && (cuisineLower.includes('street food') || cuisineLower.includes('chinese'))) {
    score += 6;
  }
  if (weatherCondition === 'hot' && (cuisineLower.includes('healthy') || cuisineLower.includes('desserts'))) {
    score += 6;
  }
  if (weatherCondition === 'cold' && (cuisineLower.includes('north indian') || cuisineLower.includes('biryani'))) {
    score += 6;
  }

  if (dish.price <= userBudget) {
    score += 5;
  }
  if (dish.isHistoryFavorite) {
    score += 14;
  }
  score -= Math.min(10, Math.floor(dish.etaMins / 8));

  const reasonPartsEn = [weatherReasonEn, timeReasonEn].filter(Boolean);
  const reasonPartsHi = [weatherReasonHi, timeReasonHi].filter(Boolean);

  if (dish.isHistoryFavorite) {
    reasonPartsEn.push('Your past favorite');
    reasonPartsHi.push('Aapka regular favorite');
  }

  return {
    score,
    reason:
      reasonPartsEn.join(' • ') ||
      `Top rated ${dish.restaurantCuisine} match (${dish.etaMins}m)`,
    reasonHinglish:
      reasonPartsHi.join(' • ') ||
      `Best ${dish.restaurantCuisine} safe option (${dish.etaMins}m)`,
  };
}

export function buildContextHeadline(params: {
  city: string;
  timeSlot: TimeSlot;
  weatherCondition: WeatherCondition;
  tempC: number;
}): { en: string; hi: string } {
  const { city, timeSlot, weatherCondition, tempC } = params;
  const temp = `${Math.round(tempC)}°C`;

  if (weatherCondition === 'rainy') {
    return {
      en: `Rainy weather in ${city} (${temp}) — hot, crispy cravings picked for you`,
      hi: `${city} mein barish ka mausam (${temp}) — garma-garam aur crispy picks aapke liye!`,
    };
  }
  if (weatherCondition === 'hot') {
    return {
      en: `Warm ${temp} in ${city} — light, refreshing picks that won't feel heavy`,
      hi: `${city} mein garmi hai (${temp}) — kuch halka aur refreshing try karein!`,
    };
  }
  if (weatherCondition === 'cold') {
    return {
      en: `Chilly ${temp} in ${city} — hearty, warming comfort dishes`,
      hi: `${city} mein thand hai (${temp}) — garma-garam aur comforting dishes!`,
    };
  }

  const slotTitles: Record<TimeSlot, { en: string; hi: string }> = {
    breakfast: {
      en: `Fresh morning picks in ${city} (${temp})`,
      hi: `${city} mein subah ke nashta picks (${temp})`,
    },
    lunch: {
      en: `Top lunch picks in ${city} (${temp})`,
      hi: `${city} mein dopahar ke lunch picks (${temp})`,
    },
    evening_snack: {
      en: `Evening cravings in ${city} (${temp})`,
      hi: `${city} mein shaam ki cravings (${temp})`,
    },
    dinner: {
      en: `Tonight's dinner picks in ${city} (${temp})`,
      hi: `${city} mein aaj raat ke dinner picks (${temp})`,
    },
    late_night: {
      en: `Quick late-night bites in ${city} (${temp})`,
      hi: `${city} mein late-night quick bites (${temp})`,
    },
  };

  return slotTitles[timeSlot];
}
