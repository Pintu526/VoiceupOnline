// Writes public/geography/odisha-places: the districts, blocks, Gram Panchayats, villages, towns and wards of the LGD dataset, one small file
// per district. A page reads only the district it needs, not the 20 MB dataset. Run again after a new dataset:
//   node --experimental-strip-types scripts/buildOdishaPlaces.mjs
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { odishaLgdDataset as data } from "../src/businessOs/geography/OdishaLgdGenerated.ts";

// The Zilla Parishad entries spell four districts differently from the district entries of the same directory.
const parishad = { Anugul: "Angul", Baleshwar: "Balasore", Jajapur: "Jajpur", Kendujhar: "Keonjhar" };
const order = (a, b) => a[1].localeCompare(b[1], "en", { numeric: true }) || a[0].localeCompare(b[0]);
export function odishaPlaceFiles() {
  const byId = new Map(data.nodes.map(node => [node.id, node])), level = name => data.nodes.filter(node => node.level === name), kind = name => data.nodes.filter(node => node.kind === name);
  const samiti = new Map(kind("panchayat_samiti").map(node => [node.code, node])), districts = level("district"), files = {};
  const bodies = level("local_body"), councils = bodies.filter(node => ["gram_panchayat"].includes(node.kind)), towns = bodies.filter(node => ["municipal_corporation", "municipality", "nagar_panchayat"].includes(node.kind));
  const villagesOf = Map.groupBy(level("village"), node => node.metadata?.gramPanchayatCodes || `block:${node.parentId}`), wardsOf = Map.groupBy(level("ward"), node => node.parentId);
  const pair = node => [node.code, node.name];
  for (const district of districts) {
    const blocks = level("block").filter(node => node.parentId === district.id).map(block => [...pair(block),
      councils.filter(node => node.parentId === block.id).map(node => [...pair(node), (villagesOf.get(node.code) ?? []).map(pair).sort(order)]).sort(order),
      (villagesOf.get(`block:${block.id}`) ?? []).map(pair).sort(order)]).sort(order);
    const own = node => { const zilla = byId.get(samiti.get(node.metadata?.officialPanchayatSamitiCode)?.parentId)?.name; return zilla && (parishad[zilla] ?? zilla) === district.name; };
    // The directory names a Panchayat Samiti for these, but not one certain block.
    const unplaced = councils.filter(node => !node.parentId && own(node)).map(node => [...pair(node), samiti.get(node.metadata.officialPanchayatSamitiCode).name, (villagesOf.get(node.code) ?? []).map(pair).sort(order)]).sort(order);
    files[`${district.code}.json`] = { v: 1, source: data.datasetVersion, district: pair(district), blocks, unplaced,
      // Villages that the directory ties to the district only.
      loose: (villagesOf.get(`block:${district.id}`) ?? []).map(pair).sort(order),
      towns: towns.filter(node => node.parentId === district.id).map(town => [...pair(town), town.kind, (wardsOf.get(town.id) ?? []).map(ward => [ward.code, ward.metadata?.wardNumber ? String(ward.metadata.wardNumber) : ward.name]).sort(order)]).sort(order) };
  }
  files["index.json"] = { v: 1, source: data.datasetVersion, publisher: data.source.name, homepage: data.source.homepage, districts: districts.map(pair).sort(order) };
  return files;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public/geography/odisha-places"); fs.mkdirSync(out, { recursive: true });
  for (const [name, value] of Object.entries(odishaPlaceFiles())) fs.writeFileSync(path.join(out, name), JSON.stringify(value) + "\n");
}
