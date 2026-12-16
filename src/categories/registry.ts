import type { Category } from "../core/types";
import { itHelpdesk } from "./it-helpdesk";
import { retailSupport } from "./retail-support";

/** Adding a vertical = adding a Category (policy, tools, seed state, scenarios, rubric). No runner changes. */
export const categories: Category[] = [retailSupport, itHelpdesk];

export function getCategory(id: string): Category {
  const c = categories.find((x) => x.id === id);
  if (!c) throw new Error(`Unknown category "${id}". Known: ${categories.map((x) => x.id).join(", ")}`);
  return c;
}
