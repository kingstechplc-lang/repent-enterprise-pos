// Repent Enterprise — category-tree helpers.
// Semantics everywhere in the system: a grant, rule or promotion scoped to a
// category covers that category AND ALL of its descendants (subtree). Products
// are typically filed under leaf categories, so exact-id matching silently
// hides them — always match through the closure.
// Developed and Powered by KINGSTECH PLC.

export type CategoryEdge = { id: string; parentId: string | null };

/** Build a parent -> children index for a category tree. */
export function categoryChildIndex(categories: CategoryEdge[]): Map<string, string[]> {
  const kids = new Map<string, string[]>();
  for (const c of categories) {
    if (!c.parentId) continue;
    const arr = kids.get(c.parentId);
    if (arr) arr.push(c.id);
    else kids.set(c.parentId, [c.id]);
  }
  return kids;
}

/** Expand a set of category ids to the union of their subtrees (the granted
 *  ids themselves included). Unknown ids pass through unchanged. */
export function categoryClosure(categories: CategoryEdge[], granted: Iterable<string>): Set<string> {
  const kids = categoryChildIndex(categories);
  const out = new Set<string>();
  const stack = [...granted];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    const children = kids.get(id);
    if (children) for (const c of children) stack.push(c);
  }
  return out;
}
