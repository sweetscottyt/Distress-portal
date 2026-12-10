import { grantEagle } from "./grantEagle.js";
import { grantHerald } from "./grantHerald.js";
import { grantSheriff } from "./grantSheriff.js";
import { grantTaxTitle } from "./grantTaxTitle.js";
import { kingTax } from "./kingTax.js";
import { rentonCode } from "./rentonCode.js";
import type { SourceModule } from "./types.js";

export const SOURCES: SourceModule[] = [rentonCode, kingTax, grantEagle, grantHerald, grantSheriff, grantTaxTitle];

export function sourceById(id: string): SourceModule | undefined {
  return SOURCES.find((source) => source.id === id);
}
