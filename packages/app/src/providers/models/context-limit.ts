import type { ConfigEntry } from "@hadrycode/client/promise"
import type { ModelConfig } from "@/providers/credentials/form"

/** Smallest context window the editor accepts; windows smaller than this keep their own bound. */
export const MIN_CONTEXT_WINDOW = 1024

function mergeModelConfig(current: ModelConfig | undefined, next: ModelConfig): ModelConfig {
  if (!current) return next

  const merged: ModelConfig = { ...current }

  if (next.name !== undefined) merged.name = next.name

  if (next.capabilities !== undefined) merged.capabilities = { ...current.capabilities, ...next.capabilities }

  if (next.limit !== undefined) merged.limit = { ...current.limit, ...next.limit }

  return merged
}

/** Merges the provider's model overrides from every config document, latest last. */
export function configuredProviderModels(
  entries: readonly ConfigEntry[],
  providerID: string,
): Record<string, ModelConfig> {
  return entries.reduce<Record<string, ModelConfig>>((models, entry) => {
    if (entry.type !== "document") return models

    const configured = entry.info.providers?.[providerID]?.models

    if (!configured) return models

    for (const [id, config] of Object.entries(configured)) {
      models[id] = mergeModelConfig(models[id], config)
    }

    return models
  }, {})
}

/** Keeps only the model fields `config.update` accepts, since it replaces the provider's model map. */
export function writableModelConfig(model: ModelConfig): ModelConfig {
  const writable: ModelConfig = {}

  if (model.name !== undefined) writable.name = model.name

  if (model.capabilities !== undefined) writable.capabilities = model.capabilities

  if (model.limit !== undefined) writable.limit = model.limit

  return writable
}

/** The catalog context window a model can be lowered from. */
export function contextWindowMaximum(
  limit: { context: number; input?: number; output?: number },
  defaultLimit?: { context: number; input?: number; output?: number },
): number {
  const value = defaultLimit?.context ?? limit.context

  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 1
}

/** Parses a user-typed token count; commas and Arabic-Indic digits are accepted. */
export function parseContextWindow(text: string): number | undefined {
  const normalized = text
    .trim()
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[,\s_٬]/g, "")

  if (!/^\d+$/.test(normalized)) return undefined
  const value = Number(normalized)

  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

/** Clamps a context window between the editor minimum and the catalog default. */
export function clampContextWindow(value: number, maximum: number): number {
  const min = Math.min(MIN_CONTEXT_WINDOW, maximum)

  if (!Number.isFinite(value)) return maximum

  return Math.min(maximum, Math.max(min, Math.floor(value)))
}

/**
 * Returns a `config.update` model map with the model's context limit set, or cleared when the value
 * reaches the catalog default. Other models keep their writable fields and other limits are preserved.
 */
export function withContextWindow(
  models: Record<string, ModelConfig>,
  modelID: string,
  context: number | undefined,
  maximum: number,
) {
  const nearest = context === undefined ? undefined : clampContextWindow(context, maximum)
  const applied = nearest !== undefined && nearest < maximum ? nearest : undefined
  const next: Record<string, ModelConfig> = {}

  for (const [id, model] of Object.entries(models)) {
    const writable = writableModelConfig(model)

    if (id === modelID) {
      const limit = { ...writable.limit }

      if (applied === undefined) delete limit.context
      else limit.context = applied

      if (Object.keys(limit).length > 0) writable.limit = limit
      else delete writable.limit

      if (Object.keys(writable).length > 0) next[id] = writable
      continue
    }

    next[id] = writable
  }

  if (!(modelID in models) && applied !== undefined) next[modelID] = { limit: { context: applied } }

  return next
}

/** A power-of-two slider step that gives roughly a hundred positions across the usable range. */
export function contextWindowStep(maximum: number): number {
  const min = Math.min(MIN_CONTEXT_WINDOW, maximum)
  const range = Math.max(1, maximum - min)

  return 2 ** Math.max(0, Math.floor(Math.log2(Math.max(1, Math.floor(range / 100)))))
}
