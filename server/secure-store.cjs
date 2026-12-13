'use strict';
const {randomBytes,createCipheriv,createDecipheriv,randomUUID}=require('node:crypto');
const {getStore}=require('@netlify/blobs');
const {PublicError}=require('./access.cjs');
const project=require('./project.json');
const aad=Buffer.from('SAM-Gestao.billing.v1|'+project.url+'|'+project.site);
const conflict=()=>new PublicError(409,'A configuração mudou em outra janela. Atualize o painel antes de salvar de novo.','configuration_changed');
const unavailable=()=>new PublicError(503,'O armazenamento privado do painel não respondeu. Confira a publicação das funções na Netlify.','private_storage');
function seal(state,key) {
  const iv=randomBytes(12);
  const enc=createCipheriv('aes-256-gcm',key,iv,{authTagLength:16});
  enc.setAAD(aad);
  const body=Buffer.concat([enc.update(JSON.stringify(state),'utf8'),enc.final()]);
  return Buffer.concat([iv,enc.getAuthTag(),body]).toString('base64');
}
function open(envelope,key) {
  const bytes=Buffer.from(envelope,'base64');
  const dec=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12),{authTagLength:16});
  dec.setAAD(aad);
  dec.setAuthTag(bytes.subarray(12,28));
  return JSON.parse(Buffer.concat([dec.update(bytes.subarray(28)),dec.final()]).toString('utf8'));
}
// O SDK recebe o contexto da função Netlify. Nenhuma entrada HTTP escolhe lojas ou chaves.
// O material de cifragem fica separado dos dados. Ambos são privados do mesmo site.
function makeStore(factory=getStore) {
  function stores(){
    const at=name=>factory({name,consistency:'strong'});
    return {data:at('sam-billing-private-v1'),keys:at('sam-billing-keys-v1')};
  }
  async function keyFor(keys,create) {
    let raw=await keys.get('production');
    if(raw===null && create){
      const candidate=randomBytes(32).toString('base64');
      const result=await keys.set('production',candidate,{onlyIfNew:true});
      raw=result.modified?candidate:await keys.get('production');
    }
    if(!raw||Buffer.from(raw,'base64').length!==32)throw unavailable();
    return Buffer.from(raw,'base64');
  }
  return {
    async read(){
      try {
        const {data,keys}=stores();
        const entry=await data.getWithMetadata('production');
        if (!entry) return {etag:null,state:{revision:'start'}};
        if(!entry.etag) throw unavailable();
        const state=open(entry.data,await keyFor(keys,false));
        if(!state?.revision) throw unavailable();
        return {etag:entry.etag,state};
      }catch{throw unavailable();}
    },
    async write(snapshot,updates){
      try {
        const {data,keys}=stores();
        const state={...snapshot.state,...updates,revision:randomUUID()};
        const key=await keyFor(keys,!snapshot.etag);
        const r=await data.set('production',seal(state,key),snapshot.etag?{onlyIfMatch:snapshot.etag}:{onlyIfNew:true});
        if(!r.modified) throw conflict();
        return state;
      }catch(err){throw err instanceof PublicError?err:unavailable();}
    }
  };
}
module.exports={makeStore,conflict};
