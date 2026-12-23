// Public administrative names only. Preserve gaps in the source instead of guessing codes.
import fs from "node:fs";
const root = "public/geography/india-soi-2023/";
const features = file => JSON.parse(fs.readFileSync(root + file + ".json", "utf8")).features.filter(x=>/^\d+$/.test(x.code));
const index = Object.fromEntries(features("india").map(({code,label})=>[code,{
  name: label, districts:Object.fromEntries(features("state-"+code).map(d=>[d.code,d.label]))
}]));
fs.writeFileSync("src/businessOs/location/smart/districts.json",JSON.stringify(index,null,2)+"\n");
