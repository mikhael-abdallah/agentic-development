"use client";

import { createContext } from "react";
import type { Pair } from "./replay";

export const StudyContext = createContext<((pair: Pair) => void) | null>(null);
