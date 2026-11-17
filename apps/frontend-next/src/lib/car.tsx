import { createContext, useContext, useState } from 'react';
import type React from 'react';
import type { ReactNode } from 'react';
import { useNumberField, type NumberField } from '../hooks/useNumberField';

/**
 * The car under discussion, shared by every tab.
 *
 * Each tab used to hold its own `unit`, `year` and `mileage`. A reader who
 * picked their car on "What one car is worth", then moved to "What to bid" to
 * see what they should pay for it, was silently shown a different car — each
 * tab defaulted to the Camry and none of them said so. The two screens
 * disagreed about the same question and looked like they agreed.
 *
 * So the selection lives once, here. `unit` is empty until a list has loaded
 * and a tab resolves a default from it; `setUnit` from any tab moves all of
 * them. Year and mileage keep the debounced text/value split from
 * `useNumberField`, because sharing them would otherwise mean one tab's
 * half-typed mileage firing another tab's request.
 */
export interface Car {
  unit: string;
  /** Accepts an updater, so a tab can seed a default only when none is set. */
  setUnit: React.Dispatch<React.SetStateAction<string>>;
  year: NumberField;
  mileage: NumberField;
}

const Ctx = createContext<Car | null>(null);

export function CarProvider({ children }: { children: ReactNode }) {
  const [unit, setUnit] = useState('');
  const year = useNumberField(2015, 1995, 2027);
  const mileage = useNumberField(180000, 1000, 500000);
  return <Ctx.Provider value={{ unit, setUnit, year, mileage }}>{children}</Ctx.Provider>;
}

export function useCar(): Car {
  const c = useContext(Ctx);
  if (!c) throw new Error('useCar outside CarProvider');
  return c;
}
