'use strict';
const project = require('./project.json');
class PublicError extends Error {
  constructor(status, message, code = 'request_failed') { super(message); this.status = status; this.code = code; }
}
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const cents = value => Math.round(Number(value) * 100);
const headers = event => Object.fromEntries(Object.entries(event.headers || {}).map(([k,v]) => [k.toLowerCase(), v]));
const json = (statusCode, body) => ({statusCode, headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}, body:JSON.stringify(body)});
function bodyOf(event) {
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '{}';
  if (Buffer.byteLength(raw) > 12000) throw new PublicError(413, 'Solicitação muito grande.');
  try { const b = JSON.parse(raw); if (!b || Array.isArray(b) || typeof b !== 'object') throw 0; return b; }
  catch { throw new PublicError(400, 'Solicitação inválida.'); }
}
// A sessão é verificada no mesmo projeto público usado pelo navegador.
// Uma falha da credencial de serviço jamais deve invalidar o login de alguém.
function userHeaders(key,jwt) {
  return {apikey:key, Authorization:'Bearer '+jwt};
}
function privateHeaders(key) {
  return key.startsWith('sb_secret_') ? {apikey:key} : userHeaders(key,key);
}
function validPrivateKey(key) {
  if (typeof key!=='string') return false;
  if (/^sb_secret_[A-Za-z0-9_-]{12,}$/.test(key)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    const claims=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString('utf8'));
    return claims.role==='service_role' && (!claims.ref || project.url==='https://'+claims.ref+'.supabase.co');
  } catch {return false;}
}
const wrongService=()=>new PublicError(503,
  'O Supabase recusou a chave de servidor. No ADM, abra Mercado Pago e confira a conexão com o Supabase.','database_key');
async function upstream(request,url,options={},source) {
  let r,data;
  try {
    r=await request(url,{...options,redirect:'error',signal:AbortSignal.timeout(11000)});
    const raw=await r.text();
    try {data=raw?JSON.parse(raw):null;} catch {if(r.ok)throw Error();data=null;}
  } catch {
    throw new PublicError(503,source==='mercadopago'?'Sem resposta do Mercado Pago. Tente novamente.':'Sem resposta do Supabase. Tente novamente.','upstream_connection');
  }
  if (r.ok) return data;
  if (r.status===429) throw new PublicError(429,'Muitas tentativas. Aguarde um minuto e tente de novo.','limit');
  if (source==='mercadopago') {
    const invalid=[401,403].includes(r.status);
    throw new PublicError(502,invalid?'O Mercado Pago recusou o Access Token. Confira a credencial de produção da conta recebedora.':
      'O Mercado Pago não confirmou a solicitação. Aguarde e tente novamente.','mp_'+r.status);
  }
  if (source==='session') {
    if (/api key|apikey/i.test(String(data?.message||'')))
      throw new PublicError(503,'Confira a chave pública do projeto Supabase usada no site.','public_key');
    if ([401,403].includes(r.status)||['bad_jwt','session_not_found','session_expired','user_not_found'].includes(data?.error_code))
      throw new PublicError(401,'Seu login precisa ser renovado. Entre novamente se a mensagem persistir.','session_expired');
  }
  if (source==='database' && [401,403].includes(r.status)) throw wrongService();
  // Uma chamada depois de gravar o plano pode falhar. Não repetir uma operação já iniciada.
  if(source==='user_query'&&r.status===401)
    throw new PublicError(409,'Atualize a situação da assinatura antes de repetir a operação.','refresh_status');
  if(['PGRST202','PGRST204','PGRST205','42P01','42883','42703'].includes(data?.code))
    throw new PublicError(503,'Falta uma função, tabela ou coluna da versão 2.3.1 no banco. Confira a atualização do SAM Gestão.','database_schema');
  throw new PublicError(502,'Não foi possível concluir a operação no Supabase. Consulte a situação antes de repetir.','database_error');
}
async function sessionUser(event,base,key,request) {
  const m=/^Bearer (\S+)$/i.exec(headers(event).authorization||'');
  if (!m) throw new PublicError(401,'Entre na sua conta para continuar.','login_required');
  const user=await upstream(request,base+'/auth/v1/user',{headers:userHeaders(key,m[1])},'session');
  if (!uuid(user?.id)||!user.email||!user.email_confirmed_at) throw new PublicError(403,'Confirme o e-mail da sua conta para continuar.','email_required');
  return {user,jwt:m[1]};
}
async function ownerSession(event,request) {
  const {user,jwt}=await sessionUser(event,project.url,project.publicKey,request);
  const a=await upstream(request,project.url+'/rest/v1/rpc/sam22_access_status',{
    method:'POST',headers:{...userHeaders(project.publicKey,jwt),'Content-Type':'application/json'},body:'{}'
  },'user_query');
  if (a?.is_owner!==true) throw new PublicError(403,'Apenas o ADM responsável pode alterar as credenciais.','owner_required');
  if (a.cycle_days!==30) throw new PublicError(503,'Confira a atualização do banco para o plano de 30 dias.','database_schema');
  return {uid:user.id,jwt};
}
module.exports={PublicError,uuid,cents,headers,json,bodyOf,upstream,userHeaders,privateHeaders,sessionUser,ownerSession,validPrivateKey,wrongService};
