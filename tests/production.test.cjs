'use strict';
// Verificações locais de integridade. Sem logins, pagamentos ou notificações geradas.
const test=require('node:test'),assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {BlobsServer}=require('@netlify/blobs/server');
const {getStore}=require('@netlify/blobs');
const {makeStore}=require('../server/secure-store.cjs');
const {effective}=require('../server/panel.cjs');
const {privateHeaders,userHeaders,validPrivateKey}=require('../server/access.cjs');
const {site,publicKey}=require('../server/project.json');
const open=async name=>(await import('../netlify/functions/'+name+'.js')).default;
test('as funções publicadas exigem uma sessão antes de procurar qualquer segredo',async()=>{
  for(const name of ['mp-admin','billing']){
    const handle=await open(name);
    const r=await handle(new Request(site+'/.netlify/functions/'+name,{method:'POST'}));
    assert.equal(r.status,401);
    assert.equal((await r.json()).code,'login_required');
    assert.equal(r.headers.get('Cache-Control'),'no-store');
  }
});
test('o domínio de publicação é obrigatório para o painel',async()=>{
  const handle=await open('mp-admin');
  const r=await handle(new Request('http://localhost/.netlify/functions/mp-admin',{method:'POST'}));
  assert.equal(r.status,403);
});
test('consulta de versão não confirma notificação e não retorna dados de configuração',async()=>{
  const handle=await open('mercadopago-webhook');
  const r=await handle(new Request(site+'/.netlify/functions/mercadopago-webhook'));
  assert.deepEqual(await r.json(),{service:'SAM Gestão',version:'2.3.2',method:'POST'});
});
test('nenhuma chave pública serve para conceder acesso administrativo',()=>{
  assert.ok(publicKey.startsWith('sb_publishable_'));
  assert.equal(validPrivateKey(publicKey),false);
  assert.equal(validPrivateKey(''),false);
  assert.ok(!Object.hasOwn(privateHeaders('sb_secret_'+randomBytes(24).toString('base64url')),'Authorization'));
  assert.equal(userHeaders(publicKey,randomBytes(32).toString('hex')).apikey,publicKey);
  assert.equal(effective({SUPABASE_ANON_KEY:'',APP_URL:''},{}).SUPABASE_ANON_KEY,publicKey);
});
test('armazenamento local do SDK da Netlify cifra o conteúdo, bloqueia concorrência e detecta alterações',async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'sam-gestao-'));
  const server=new BlobsServer({directory:folder,logger:()=>{}});
  try{
    const {port}=await server.start();
    const endpoint='http://127.0.0.1:'+port;
    assert.ok(!globalThis.netlifyBlobsContext&&!process.env.NETLIFY_BLOBS_CONTEXT,'Verificação exclusiva do ambiente local');
    const factory=options=>getStore({...options,siteID:'sam-local',token:randomBytes(32).toString('hex'),edgeURL:endpoint,uncachedEdgeURL:endpoint});
    const s=makeStore(factory),other=makeStore(factory);
    const first=await s.read();
    const random=randomBytes(32).toString('hex');
    const saved=await s.write(first,{marker:random});
    const after=await other.read();
    assert.equal(after.state.marker,random);
    assert.equal(after.state.revision,saved.revision);
    const ciphertext=await factory({name:'sam-billing-private-v1'}).get('production');
    assert.ok(ciphertext&&!ciphertext.includes(random));
    await assert.rejects(other.write(first,{marker:'forbidden'}),{code:'configuration_changed'});
    await other.write(after,{marker:'new'});
    await assert.rejects(s.write(after,{marker:'old'}),{code:'configuration_changed'});
    assert.equal((await s.read()).state.marker,'new');
    await factory({name:'sam-billing-private-v1'}).set('production',ciphertext.slice(0,28)+'broken');
    await assert.rejects(s.read(),{code:'private_storage'});
  }finally{await server.stop();await fs.rm(folder,{recursive:true,force:true});}
});
