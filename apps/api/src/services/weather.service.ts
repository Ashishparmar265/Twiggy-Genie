import {
  classifyWeatherCondition,
  type WeatherCondition,
} from '@twiggy/shared';

export interface CityWeatherData {
  tempC: number;
  condition: WeatherCondition;
  description: string;
  precipitationMm: number;
  isLive: boolean;
  isOverride: boolean;
}

interface CachedWeather {
  data: CityWeatherData;
  expiresAt: number;
}

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map<string, CachedWeather>();

function describeWmoCode(code: number, tempC: number): string {
  if (code >= 95) return 'Thunderstorm';
  if (code >= 80 && code <= 82) return 'Rain showers';
  if (code >= 61 && code <= 67) return 'Rainy';
  if (code >= 51 && code <= 57) return 'Light drizzle';
  if (code === 45 || code === 48) return 'Misty / Foggy';
  if (code === 3) return 'Overcast clouds';
  if (code === 1 || code === 2) return 'Partly cloudy';
  if (tempC >= 32) return 'Hot & sunny';
  if (tempC <= 20) return 'Cool & crisp';
  return 'Clear sky';
}

function simulatedWeatherForOverride(
  override: WeatherCondition,
): CityWeatherData {
  switch (override) {
    case 'rainy':
      return {
        tempC: 23,
        condition: 'rainy',
        description: 'Monsoon rain (Simulated)',
        precipitationMm: 4.5,
        isLive: false,
        isOverride: true,
      };
    case 'hot':
      return {
        tempC: 37,
        condition: 'hot',
        description: 'Hot afternoon sun (Simulated)',
        precipitationMm: 0,
        isLive: false,
        isOverride: true,
      };
    case 'cold':
      return {
        tempC: 15,
        condition: 'cold',
        description: 'Chilly evening breeze (Simulated)',
        precipitationMm: 0,
        isLive: false,
        isOverride: true,
      };
    case 'pleasant':
      return {
        tempC: 26,
        condition: 'pleasant',
        description: 'Pleasant weather (Simulated)',
        precipitationMm: 0,
        isLive: false,
        isOverride: true,
      };
  }
}

export async function getCityWeather(params: {
  city: string;
  lat: number;
  lng: number;
  weatherOverride?: WeatherCondition;
}): Promise<CityWeatherData> {
  if (params.weatherOverride) {
    return simulatedWeatherForOverride(params.weatherOverride);
  }

  const roundedLat = (Math.round(params.lat * 10) / 10).toFixed(1);
  const roundedLng = (Math.round(params.lng * 10) / 10).toFixed(1);
  const cacheKey = `${params.city.toLowerCase()}:${roundedLat},${roundedLng}`;
  const now = Date.now();
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
    params.lat.toFixed(4),
  )}&longitude=${encodeURIComponent(
    params.lng.toFixed(4),
  )}&current=temperature_2m,precipitation,rain,weather_code&timezone=Asia%2FKolkata`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        precipitation?: number;
        rain?: number;
        weather_code?: number;
      };
    };

    const tempC =
      typeof json.current?.temperature_2m === 'number'
        ? json.current.temperature_2m
        : 27;
    const rainMm =
      typeof json.current?.rain === 'number' ? json.current.rain : 0;
    const precipitationMm =
      typeof json.current?.precipitation === 'number'
        ? json.current.precipitation
        : rainMm;
    const weatherCode =
      typeof json.current?.weather_code === 'number'
        ? json.current.weather_code
        : 0;

    const condition = classifyWeatherCondition({
      tempC,
      precipitationMm,
      rainMm,
      weatherCode,
    });

    const data: CityWeatherData = {
      tempC,
      condition,
      description: describeWmoCode(weatherCode, tempC),
      precipitationMm,
      isLive: true,
      isOverride: false,
    };

    weatherCache.set(cacheKey, {
      data,
      expiresAt: now + WEATHER_CACHE_TTL_MS,
    });
    return data;
  } catch {
    const fallback: CityWeatherData = {
      tempC: 27,
      condition: 'pleasant',
      description: 'Pleasant weather (fallback)',
      precipitationMm: 0,
      isLive: false,
      isOverride: false,
    };
    weatherCache.set(cacheKey, {
      data: fallback,
      expiresAt: now + 2 * 60 * 1000,
    });
    return fallback;
  }
}
