import { describe, it, expect } from 'vitest';
import { Car, Gem, Home, Palmtree, Plane, Target } from 'lucide-react';
import { goalVisual } from './goalVisual';

describe('goalVisual', () => {
  it('draws a symbol for each kind of goal', () => {
    expect(goalVisual('RETIREMENT', 'Retire at 55').Icon).toBe(Palmtree);
    expect(goalVisual('VEHICLE_PURCHASE', 'CAR').Icon).toBe(Car);
    expect(goalVisual('HOME_PURCHASE', 'Flat').Icon).toBe(Home);
  });

  it('lets the name decide for a custom goal', () => {
    expect(goalVisual('CUSTOM', 'Sister wedding').Icon).toBe(Gem);
    expect(goalVisual('CUSTOM', 'Europe trip').Icon).toBe(Plane);
    expect(goalVisual('CUSTOM', 'Something else').Icon).toBe(Target);
  });

  it('keeps the kind for a goal that already has one', () => {
    expect(goalVisual('RETIREMENT', 'Home loan free').Icon).toBe(Palmtree);
  });
});
