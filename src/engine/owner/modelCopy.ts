import { Layers, Package, Wrench } from "lucide-react";
import { availableModels } from "./drafts";
import type { OwnerKey, OwnerTranslate } from "./copy.ts";

const names: Readonly<Partial<Record<string, OwnerKey>>> = {
  product: "product", service: "service", hybrid: "hybrid", directory: "directoryModel",
  booking: "bookingModel", membership: "membershipModel", education: "educationModel",
  workflow: "workflowModel", custom: "customModel", "team-directory": "teamModel"
};

export function modelLabel(key: string, t: OwnerTranslate): string {
  const label = Object.prototype.hasOwnProperty.call(names, key) ? names[key] : undefined;
  return label ? t(label) : key.replace(/[-.]/g, " ");
}

export function modelIcon(model: string) {
  const offerings = availableModels.find(({ key }) => key === model)?.offerings ?? [];
  return offerings.length > 1 ? Layers : offerings.includes("product") ? Package : offerings.includes("service") ? Wrench : Layers;
}

export const modelHelp = { product: "productHelp", service: "serviceHelp", hybrid: "hybridHelp" } as const;
