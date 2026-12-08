import { useEffect, useState } from "react";
import { earlyWarningService, type CatalogItem, type CatalogName, type Catalogs } from "../../services/early-warning.service";

let cache: Promise<Catalogs> | null = null;

/** Active catalog items (§5), loaded once per page load. `reload` after editing them in P-06. */
export function useCatalogs() {
  const [catalogs, setCatalogs] = useState<Catalogs | null>(null);
  useEffect(() => {
    cache ??= earlyWarningService.listCatalogs();
    cache.then(setCatalogs).catch(() => {
      cache = null;
    });
  }, []);
  const items = (name: CatalogName): CatalogItem[] =>
    catalogs?.catalogs.find((c) => c.catalog === name)?.items ?? [];
  return { loaded: catalogs !== null, items };
}

export function invalidateCatalogs() {
  cache = null;
}

export const MIN_NOTE = 10;
