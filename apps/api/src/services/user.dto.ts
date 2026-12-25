import type { User } from '@twiggy/db';

export function formatUserProfile(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens: user.allergens,
    budget: user.budget,
    is_eval: user.isEval,
  };
}
