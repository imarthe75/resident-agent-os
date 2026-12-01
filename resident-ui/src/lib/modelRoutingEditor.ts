type ObjectMap = Record<string, unknown>;

function isObject(value: unknown): value is ObjectMap {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Update one existing model mapping, preserving the rest of the routing document. */
export function updateRoutingModel(content: string, tier: string, provider: string, previous: string, model: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(model)) {
    throw new Error("Identificador de modelo inválido.");
  }
  const config: unknown = JSON.parse(content);
  if (!isObject(config) || !isObject(config.tiers) || !Object.hasOwn(config.tiers, tier)) {
    throw new Error("Nivel de ruteo inexistente.");
  }
  const selectedTier = config.tiers[tier];
  if (!isObject(selectedTier) || !isObject(selectedTier.providers) || !Object.hasOwn(selectedTier.providers, provider)) {
    throw new Error("Proveedor inexistente en este nivel.");
  }
  if (typeof selectedTier.providers[provider] !== "string") {
    throw new Error("El modelo actual no es válido.");
  }
  if (selectedTier.providers[provider] !== previous) {
    throw new Error("La configuración cambió; recarga antes de guardar.");
  }
  selectedTier.providers[provider] = model;
  return JSON.stringify(config, null, 2) + "\n";
}
