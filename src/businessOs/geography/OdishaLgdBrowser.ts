// The LGD dataset of Odisha as the browser uses it: the nodes of OdishaLgdGenerated.ts, rebuilt from a packed text a tenth of the size.
import type { GeographyDataset, GeographyNode } from "./types.ts";
import { packedOdisha } from "./OdishaLgdPacked.ts";

type Extra = { a?: number[]; id?: string };
type Row = [shape: number, code: string, name: string, parent: number, meta: number, ...rest: (string | 0 | Extra)[]];
const packed = JSON.parse(packedOdisha) as { head: Omit<GeographyDataset, "nodes">; shapes: [string | null, 0 | 1, Partial<GeographyNode>][]; metas: string[][]; nodes: Row[] };
const nodes: GeographyNode[] = new Array(packed.nodes.length);
/** A parent can stand after its child in the list, so each node is made when it is first needed. */
function node(at: number): GeographyNode {
  if (nodes[at]) return nodes[at];
  const [shape, code, name, parentAt, meta, ...rest] = packed.nodes[at], [prefix, owned, common] = packed.shapes[shape], keys = meta < 0 ? [] : packed.metas[meta];
  const extra = Object.assign({}, ...rest.slice(keys.length)) as Extra, parent = parentAt < 0 ? undefined : node(parentAt);
  return nodes[at] = {
    ...common, id: extra.id ?? `${owned ? parent!.id : ""}${prefix}${code}`, code, name, ...(parent ? { parentId: parent.id } : {}),
    ancestorIds: extra.a ? extra.a.map(ancestor => node(ancestor).id) : [...parent!.ancestorIds, parent!.id],
    ...(meta < 0 ? {} : { metadata: Object.fromEntries(keys.map((key, i) => [key, rest[i] === 0 ? code : rest[i]])) })
  } as GeographyNode;
}
for (let at = 0; at < packed.nodes.length; at += 1) node(at);
export const odishaLgdDataset: GeographyDataset = { ...packed.head, nodes };
