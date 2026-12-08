import { compileBlueprint, type BlueprintLimits } from "./blueprint.ts";
import { hasOwn } from "./validation.ts";
import type { EngineRegistry } from "./registry.ts";

export function composeBlueprintPreview(input: unknown, locale: string, registry: EngineRegistry, limits?: BlueprintLimits) {
  const result = compileBlueprint(input, registry, limits);
  if (!result.ok) return result;

  const { blueprint, readiness } = result;
  const readyCapabilities = new Set(readiness.filter((item) => item.effective === "READY").map((item) => item.key));
  const localized = hasOwn(blueprint.locales, locale) ? blueprint.locales[locale] : {};
  const fallback = blueprint.locales[blueprint.defaultLocale];
  const translate = (key: string) => hasOwn(localized, key) ? localized[key] : fallback[key];

  return {
    ok: true as const,
    pages: blueprint.pages.map((page) => ({
      slug: page.slug,
      title: translate(page.titleKey),
      components: page.components.map((component) => {
        const contract = registry.components.get(component.key)!;
        return {
          key: component.key,
          label: component.labelKey ? translate(component.labelKey) : undefined,
          landmark: contract.accessibility.landmark,
          props: component.props,
          ready: contract.capabilities.every((key) => readyCapabilities.has(key)),
          events: Object.entries(component.bindings ?? {}).map(([event, service]) => ({
            event,
            readiness: registry.services.get(service)!.readiness,
            enabled: false as const
          }))
        };
      })
    }))
  };
}
