import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import ts from 'typescript';
import vm from 'node:vm';
import * as media from '../src/campaignStudio/media.ts';
import {startNative,nativeSkip} from './support/nativePg.mjs';

const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const fixture=new File(['%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF'],'legislative.pdf',{type:'application/pdf'});
test('creation media rejects mismatched, oversized, executable and duplicate attachments',async()=>{
  for(const file of [new File(['bad'],'test.docx'), new File(['%PDF-1.4 /JavaScript %%EOF'],'example.pdf'),new File([new Uint8Array(media.MAX_BYTES+1)],'example.pdf'),new File([Uint8Array.of(255,216,255,217)],'banner.jpg')])
    await assert.rejects(media.describeFile(file,''));
  const entry=await media.describeFile(fixture);
  assert(media.validManifest([entry]));
  for(const invalid of [[entry,entry],[{...entry,file:fixture}],[{...entry,name:'../file.pdf'}],[{...entry,id:'wrong'}]])
    assert(!media.validManifest(invalid));
});

/** A small Word file as Word writes it, without compression. */
function word(extra={}){
  const parts={'[Content_Types].xml':'<Types>application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml</Types>','_rels/.rels':'<Relationships/>','word/document.xml':'<w:document/>',...extra};
  const enc=new TextEncoder(),u16=n=>[n&255,n>>8&255],u32=n=>[...u16(n&65535),...u16(n>>>16)],local=[],central=[];let at=0;
  for(const [name,text] of Object.entries(parts)){
    const n=enc.encode(name),d=enc.encode(text),meta=[...u16(0),...u16(0),...u16(0),...u16(0),...u32(0),...u32(d.length),...u32(d.length),...u16(n.length),...u16(0)];
    const head=[...u32(0x04034b50),...u16(20),...meta,...n,...d];local.push(...head);
    central.push(...u32(0x02014b50),...u16(20),...u16(20),...meta,...u16(0),...u16(0),...u16(0),...u32(0),...u32(at),...n);at+=head.length;
  }
  return new File([Uint8Array.from([...local,...central,...u32(0x06054b50),...u16(0),...u16(0),...u16(Object.keys(parts).length),...u16(Object.keys(parts).length),...u32(central.length),...u32(at),...u16(0)])],'letter.docx',{type:media.DOCX});
}
test('Word files with the properties that Word itself stores are accepted; anything active in that place is refused',async()=>{
  const properties={'customXml/item1.xml':'<b:Sources/>','customXml/itemProps1.xml':'<ds:datastoreItem/>','customXml/_rels/item1.xml.rels':'<Relationships/>'};
  await media.describeFile(word());await media.describeFile(word(properties));
  for(const bad of [{'customXml/item1.bin':'x'},{'customXml/evil.xml':'<a/>'},{'customXml/../word/x.xml':'<a/>'},{'customXml/item1.xml':'<!DOCTYPE a><a/>'},{'customXml/item1.xml':'<!ENTITY a "b">'},
    {'customXml/_rels/item1.xml.rels':'<Relationship TargetMode="External"/>'},{'customXml/item1.xml':'vbaProject'},{'custom/item1.xml':'<a/>'},{'word/vbaProject.bin':'x'}])
    await assert.rejects(media.describeFile(word(bad)),/file_docx/,JSON.stringify(bad));
});
test('a campaign takes four documents and one banner, not more',()=>{
  const doc=n=>({id:String(n).repeat(64),name:`document ${n}.docx`,mime:media.DOCX,size:1000,alt:''}),banner={id:'a'.repeat(64),name:'b.jpg',mime:'image/jpeg',size:10,alt:'Banner'};
  assert(media.validManifest([banner,...[1,2,3,4].map(doc)]));
  assert(!media.validManifest([1,2,3,4,5].map(doc)));
});

export async function exercise(files){
  const objects=new Map();
  let handle,role='workspace_admin',published,active=true,user={id:'creator',email_confirmed_at:'verified'};
  const store={
    list:async folder=>({data:[...objects.keys()].filter(k=>k.startsWith(folder+'/')).map(k=>({name:k.split('/')[1]}))}),
    upload:async(k,data,options)=>{assert(!options.upsert);assert(!objects.has(k));objects.set(k,new Blob([data]));return {}},
    download:async k=>({data:objects.get(k)})
  };
  const member={eq(){return this},maybeSingle:async()=>({data:{role,active}})};
  const deps={...media,sha256Hex:async s=>createHash('sha256').update(s).digest('hex'),
    createAdminClient:()=>({storage:{from:()=>store},from:()=>({select:()=>member})}),
    getUser:async()=>user,createUserClient:()=>({rpc:async()=>({error:true})}),
    fetchCanonicalPublishedCampaignBySlug:async(_,slug)=>published&&slug==='public'?{ok:true,row:published}:{ok:false},
    corsHeaders:{},jsonResponse:(data,status=200)=>Response.json(data,{status})};
  function load(path){
    const exports={};
    vm.runInNewContext(ts.transpileModule(source('supabase/functions/'+path+'.ts'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,
      {exports,require:()=>deps,crypto,File,Response,Request,Blob,Deno:{serve:fn=>handle=fn}});
    return exports;
  }
  Object.assign(deps,load('_shared/campaignAssetScope'));
  load('voiceup-campaign-assets/index');
  async function send(scope,file){
    const body=file?new FormData():JSON.stringify(scope);
    if(file){body.set('asset',file);body.set('scope',JSON.stringify(scope))}
    const req=new Request('http://localhost/',{method:'POST',body});
    req.headers.set('content-length',String((await req.clone().arrayBuffer()).byteLength));
    return handle(req);
  }
  const scope={workspaceId:'workspace-a',campaignId:'campaign-a'};
  const entries=[];
  for(const file of files){
    for(const owner of [scope,{trial:true}]){
      const result=await send(owner,file);
      assert.equal(result.status,200);
      const entry=(await result.json()).file;
      assert.deepEqual(entry,await media.describeFile(file));
      assert.equal((await send(owner,file)).status,200);
      const read=await send({...owner,file:entry});
      assert.deepEqual(await read.arrayBuffer(),await file.arrayBuffer());
      if(owner===scope)entries.push(entry);
    }
  }
  assert.equal(objects.size,files.length*2);
  const file=entries[0];
  assert.equal((await send({...scope,workspaceId:'workspace-b',file})).status,404);
  active=false;
  assert.equal((await send({...scope,file})).status,403);
  active=true;role='supporter';
  assert.equal((await send(scope,files[0])).status,403);
  user=null;
  assert.equal((await send(scope,files[0])).status,401);
  for(const entry of entries){
    const request={slug:'public',id:entry.id};
    assert.equal((await send(request)).status,404);
    published={workspace_id:scope.workspaceId,campaign_id:scope.campaignId,campaign:{campaignMedia:[entry]}};
    const resp=await send(request);
    assert.equal(resp.status,200);assert.match(resp.headers.get('cache-control'),/no-store/);
    assert.deepEqual(await resp.arrayBuffer(),await files[entries.indexOf(entry)].arrayBuffer());
    published.campaign.campaignMedia=[];
    assert.equal((await send(request)).status,404);
  }
}
test('actual asset handler with local storage and identity fixtures isolates folders and rechecks publication',()=>exercise([fixture]));

test('native migration with prior-function fixtures preserves legacy configuration and blocks direct storage access',{skip:nativeSkip},async()=>{
 const pg=await startNative({prefix:'creation-assets-'});
 try{
 const db=await pg.connect();
 await db.query(`create role anon;create role authenticated;create role service_role;
 create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
 create table storage.objects(bucket_id text);
 alter table storage.objects enable row level security;
 grant usage on schema storage to authenticated;grant select on storage.objects to authenticated;
 create policy existing on storage.objects for select using(true);
 insert into storage.objects values('voiceup-creation-private'),('other');
 create function public.voiceup_campaign_studio_configuration(jsonb) returns jsonb language sql as $$select $1-'campaignMedia'$$;
 create function public.voiceup_campaign_studio_validate_configuration(jsonb) returns boolean language sql as $$select $1 ? 'title'$$;`);
 await db.query(source('supabase/migrations/20261210100100_campaignos_complete_revision_contract.sql').match(/create function public.voiceup_campaign_studio_apply_configuration[\s\S]*?\$\$;/i)[0]);
 await db.query(source('supabase/migrations/20261230220000_campaign_creation_assets.sql'));
 const entry=await media.describeFile(fixture);
 for(const config of [{title:'legacy'},{title:'trial',campaignMedia:[entry]},{title:'removed',campaignMedia:[]}]){
 const {rows:[row]}=await db.query("select voiceup_campaign_studio_validate_configuration($1::jsonb) ok,voiceup_campaign_studio_configuration(voiceup_campaign_studio_apply_configuration('{}',$1::jsonb)) as restored",[JSON.stringify(config)]);
 assert(row.ok);assert.deepEqual(row.restored,config);
 }
 for(const bad of [{campaignMedia:[]},{title:'bad',campaignMedia:[{...entry,id:'abc'}]},{title:'bad',campaignMedia:[entry,entry]}]){
 assert.equal((await db.query('select voiceup_campaign_studio_validate_configuration($1::jsonb) ok',[JSON.stringify(bad)])).rows[0].ok,false);
 }
 await db.query('set role authenticated');
 assert.deepEqual((await db.query('select * from storage.objects')).rows,[{bucket_id:'other'}]);
 }finally{await pg.stop()}
});


test('review and approval use the same isolated rollout endpoint',()=>{
  const backend=source('src/backend.ts');
  assert.equal(backend.split('"voiceup-trial-review"').length-1,2);
  assert.match(source('supabase/functions/voiceup-trial-review/index.ts'),/import "\.\.\/voiceup-trial-onboarding\/index\.ts"/);
});
