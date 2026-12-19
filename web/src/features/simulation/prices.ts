import { createContext, useState } from "react";
import { exampleRates, type Rates, units } from "./cost";

const storage = "simulator.default-prices.v1";
const expected = new Set(Object.keys(units));

export function validRates(value: unknown): value is Rates {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if ("tiered" in value && typeof value.tiered !== "boolean") return false;
  const entries = Object.entries(value).filter(([key]) => key !== "tiered");
  if (entries.length !== expected.size) return false;
  return entries.every(([key, v]) => expected.has(key) && amount(key, v));
}

function amount(key: string, v: unknown) {
  if (typeof v !== "number" || !Number.isFinite(v)) return false;
  return key === "hours" ? v >= 1 && v <= 744 : v >= 0 && v <= 1e12;
}

function initial() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storage) ?? "null");
    if (validRates(saved)) return saved;
  } catch { return exampleRates; }
  return exampleRates;
}

export function usePrices() {
  const [rates, change] = useState(initial);
  return { rates, change };
}

export const PriceContext = createContext<ReturnType<typeof usePrices> | undefined>(undefined);

export function remember(rates: Rates) {
  try {
    localStorage.setItem(storage,JSON.stringify(rates));
    return "Saved for the next visit on this browser.";
  } catch { return "Browser storage unavailable. Export JSON to keep these prices."; }
}
