const fs=require("node:fs");
const crypto=require("node:crypto");
const {execFileSync}=require("node:child_process");
const path=require("node:path");
const repo=process.argv[2]||"D:/VoiceUp-Integration";
const accepted="4e08601e642e335aa5842ac3340e209a4dd52d03";
const file=path.join(__dirname,"baseline-"+accepted+".json");
const raw=fs.readFileSync(file);
const hash=crypto.createHash("sha256").update(raw).digest("hex");

if(hash!=="4c1c9c6140c975b9b401af02459b234c24dedbc8dac564ec17a287e53ca81dec")
 throw Error("Contribution register integrity failure");

const reg=JSON.parse(raw.toString("utf8").replace(/^\uFEFF/,""));

const git=(...args)=>execFileSync("git",
 ["--no-optional-locks","-C",repo,...args],
 {encoding:"utf8",windowsHide:true}).trimEnd();

const head=git("rev-parse","HEAD");

function ancestor(sha,target){
 try{
  git("merge-base","--is-ancestor",sha,target);
  return true;
 }catch(e){
  if(e.status===1)return false;
  throw e;
 }
}

const actual=git("diff","--raw","--no-abbrev",
 "--no-renames",reg.baseline,accepted).split(/\r?\n/);

if(JSON.stringify(actual)!==JSON.stringify(reg.recoveredChanges))
 throw Error("Registered fingerprints differ from accepted Git history");

const paths=actual.map(x=>x.split("\t")[1]);
if(paths.length!==36||paths.some(x=>!x))
 throw Error("Invalid protected file inventory");


const reviewed="c77cee897cb9bf3c69364cc3a6e7e9bcd1e34742";
const previous="f70e88488ec2bc779bdfe26ccafc8925dd628265";
if(!ancestor(reviewed,head))
 throw Error("Reviewed hosting protection missing");

if(git("rev-parse",reviewed+":scripts/release-guard/hosting-guard.mjs")!==
 "30ae8c66a35196db0381d71227aa78410d6a61e5")
 throw Error("Reviewed protection fingerprint mismatch");

if(git("diff","--name-only",accepted,reviewed,"--",...paths)!==
 "scripts/release-guard/hosting-guard.mjs")
 throw Error("Unexpected reviewed baseline changes");

if(process.argv.includes("--self-test")){
 if(changed(previous)!=="scripts/release-guard/hosting-guard.mjs")
  throw Error("Hosting guard reversal detection failed");
 console.log("Hosting guard reversal detection: PASS");
}

function changed(target){
 return git("--literal-pathspecs","diff","--name-only",
 "--no-renames",reviewed,target,"--",...paths);
}

if(process.argv.includes("--self-test")){
 if(ancestor(accepted,reg.baseline))
  throw Error("Missing contribution simulation failed");

 if(!changed(reg.baseline))
  throw Error("Overwrite detection simulation failed");

 console.log("Missing contribution detection: PASS");
 console.log("Protected content change detection: PASS");
}

for(const [id,sha] of Object.entries(reg.contributions)){
 if(!ancestor(sha,head))
  throw Error("Missing contribution: "+id);
}

if(!ancestor(accepted,head))
 throw Error("Accepted unified baseline missing");

const differences=changed(head);
if(differences)
 throw Error("Protected changes require review:\n"+differences);

if(git("status","--porcelain","--untracked-files=no"))
 throw Error("Uncommitted tracked changes require review");

console.log("Registry SHA256: PASS");
console.log("Contribution ancestry: 10/10 PASS");
console.log("Protected fingerprints: 36/36 PASS");
console.log("Candidate: "+head);
console.log("CONTRIBUTION PRESERVATION: PASS");