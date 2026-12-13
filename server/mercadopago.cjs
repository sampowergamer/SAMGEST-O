'use strict';
const { createHmac, timingSafeEqual } = require('node:crypto');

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
function config(env) {
  const supabase = String(env.SUPABASE_URL || 'https://bmlwbscjjonbhwyvhzmc.supabase.co').replace(/\/$/,'');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(supabase) || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new PublicError(503, 'O serviço de assinatura ainda está sendo configurado.', 'missing_database_config');
  }
  let appUrl;
  try { appUrl = new URL(env.APP_URL || 'https://samgestaopacoteiros.netlify.app'); if (appUrl.protocol !== 'https:' || appUrl.username || appUrl.password || appUrl.search || appUrl.hash) throw 0; }
  catch { appUrl = null; }
  return {supabase, key:env.SUPABASE_SERVICE_ROLE_KEY, appUrl:appUrl?.origin, token:env.MERCADO_PAGO_ACCESS_TOKEN,
    secret:env.MERCADO_PAGO_WEBHOOK_SECRET, mode:env.MP_MODE || 'production'};
}
function ready(c) { return Boolean(c.appUrl && c.token && !/^TEST-/i.test(c.token) && c.secret && c.mode==='production'); }
function verifySignature(event, secret, now = Date.now()) {
  if (!secret) return false;
  const h = headers(event), q = event.queryStringParameters || {}, id = q['data.id'];
  if (typeof id !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(id) || !h['x-request-id']) return false;
  const fields = {};
  for (const part of String(h['x-signature'] || '').split(',')) {
    const [key, value] = part.trim().split('='); if (fields[key]) return false; fields[key] = value;
  }
  if (!/^\d{10,13}$/.test(fields.ts || '') || !/^[a-f0-9]{64}$/i.test(fields.v1 || '')) return false;
  const timestamp = Number(fields.ts) * (fields.ts.length <= 10 ? 1000 : 1);
  if (Math.abs(now - timestamp) > 15 * 60 * 1000) return false;
  const manifest = `id:${id.toLowerCase()};request-id:${h['x-request-id']};ts:${fields.ts};`;
  const digest = createHmac('sha256',secret).update(manifest).digest();
  return timingSafeEqual(digest, Buffer.from(fields.v1,'hex'));
}

function createService(env = process.env, request = global.fetch) {
  const c = config(env);
  async function fetchJSON(url, options = {}) {
    let response;
    try { response = await request(url, {...options, signal:AbortSignal.timeout(12000)}); }
    catch { throw new PublicError(503, 'Serviço temporariamente indisponível. Tente novamente.', 'upstream_connection'); }
    const text = await response.text(); let data;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok && url.startsWith('https://api.mercadopago.com/')) {
      const msg = response.status === 401 || response.status === 403 ?
        'Verifique o Access Token de produção do Mercado Pago.' :
        'O Mercado Pago não confirmou a solicitação. Aguarde e tente novamente.';
      throw new PublicError(502,msg,'mp_'+response.status);
    }
    if (!response.ok) throw new PublicError(response.status === 401 ? 401 : 502,
      response.status === 401 ? 'Sua sessão expirou. Entre novamente.' : 'Não foi possível concluir a operação. Tente novamente.', `upstream_${response.status}`);
    return data;
  }
  const db = (path, options = {}, jwt = c.key) => fetchJSON(c.supabase + '/rest/v1/' + path, {
    ...options, headers:{apikey:c.key,...(jwt===c.key&&c.key.startsWith('sb_secret_')?{}:{Authorization:'Bearer ' + jwt}),'Content-Type':'application/json',Prefer:'return=representation',...options.headers}
  });
  const rpc = (name, data, jwt) => db('rpc/' + name, {method:'POST',body:JSON.stringify(data || {})},jwt);
  async function mp(path, options = {}) {
    if (!ready(c)) throw new PublicError(503, 'A assinatura ainda não está disponível. Aguarde a liberação pelo responsável.', 'missing_payment_config');
    return fetchJSON('https://api.mercadopago.com' + path,{...options,headers:{Authorization:'Bearer ' + c.token,'Content-Type':'application/json',...options.headers}});
  }
  const one = async (table, query) => (await db(table + '?' + query + '&limit=1'))?.[0] || null;
  const patchCheckout = (id, data) => db('sam22_checkouts?id=eq.' + encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({...data,updated_at:new Date().toISOString()})});
  let merchantPromise;
  async function merchant() {
    merchantPromise ||= mp('/users/me');
    const m=await merchantPromise;
    if (!m?.id || (m.site_id && m.site_id!=='MLB')) throw new PublicError(409,'Confira a conta brasileira do Mercado Pago.');
    return m;
  }
  async function authenticate(event) {
    const h=headers(event), match=/^Bearer (\S+)$/i.exec(h.authorization || '');
    if (!match) throw new PublicError(401,'Entre na sua conta para continuar.');
    const user = await fetchJSON(c.supabase + '/auth/v1/user',{headers:{apikey:c.key,Authorization:'Bearer ' + match[1]}});
    if (!uuid(user?.id) || !user.email || !user.email_confirmed_at) throw new PublicError(403,'Confirme o e-mail da sua conta para continuar.');
    return {user,jwt:match[1]};
  }
  async function requireOwner(user) {
    if (!await one('sam22_owners','user_id=eq.' + user.id)) throw new PublicError(403,'Esta configuração é exclusiva do responsável pela plataforma.');
  }
  async function checkPreapproval(p, checkout) {
    const seller=await merchant(), ar=p.auto_recurring || {};
    const correctPeriod=checkout.consent_version==='mp-30d-v1' ?
      Number(ar.frequency)===30 && ar.frequency_type==='days' :
      Number(ar.frequency)===1 && ar.frequency_type==='months';
    if (!p.id || !correctPeriod || p.live_mode===false || String(p.collector_id) !== String(seller.id) || String(p.external_reference) !== checkout.id ||
      ar.currency_id !== 'BRL' || cents(ar.transaction_amount) !== cents(checkout.amount) ||
      (checkout.mp_preapproval_id && checkout.mp_preapproval_id !== p.id)) {
      throw new PublicError(409,'A assinatura precisa ser conferida pelo responsável.', 'subscription_mismatch');
    }
  }
  // Só entrega o link ao cliente se o provedor respeitar o prazo já concedido.
  function checkStart(p, until) {
    if (until <= Date.now()) return;
    const scheduled = [p.auto_recurring?.start_date, p.next_payment_date]
      .filter(Boolean).map(value=>Date.parse(value));
    if (!scheduled.length || scheduled.some(t=>!Number.isFinite(t) || t < Math.floor(until/1000)*1000))
      throw new PublicError(409,'O Mercado Pago ainda não confirmou a data da primeira cobrança. Seu prazo está garantido. Tente novamente ao fim do período atual.','unconfirmed_start');
  }
  async function acceptPreapproval(p) {
    if (!uuid(String(p.external_reference))) return null;
    const checkout=await one('sam22_checkouts','id=eq.' + p.external_reference);
    if (!checkout) return null;
    await checkPreapproval(p,checkout);
    if (checkout.status==='cancelled'&&!['cancelled','canceled'].includes(p.status))
      throw new PublicError(409,'Atualize a assinatura cancelada.');
    if (!['pending','authorized','paused','cancelled','canceled'].includes(p.status)) throw new PublicError(502,'Status de assinatura não reconhecido.');
    const status=p.status === 'canceled' ? 'cancelled' : p.status;
    const checkoutUrl=validCheckoutURL(p.init_point) ? p.init_point : checkout.checkout_url;
    await patchCheckout(checkout.id,{mp_preapproval_id:p.id,status,checkout_url:checkoutUrl});
    return {...checkout,mp_preapproval_id:p.id,status,checkout_url:checkoutUrl};
  }
  async function acceptInvoice(invoice) {
    if (!invoice?.payment?.id || !invoice.preapproval_id) return;
    const preapproval=await mp('/preapproval/' + encodeURIComponent(invoice.preapproval_id));
    if (String(preapproval?.id)!==String(invoice.preapproval_id)) throw new PublicError(409,'Assinatura divergente.');
    let checkout=await one('sam22_checkouts','mp_preapproval_id=eq.'+encodeURIComponent(invoice.preapproval_id));
    // A fatura pode chegar antes da resposta da criação.
    if (!checkout) checkout=await acceptPreapproval(preapproval);
    if (!checkout) return;
    await checkPreapproval(preapproval,checkout);
    if ((invoice.external_reference && String(invoice.external_reference) !== checkout.id) || invoice.currency_id !== 'BRL' || cents(invoice.transaction_amount) !== cents(checkout.amount)) {
      throw new PublicError(409,'Fatura divergente.', 'invoice_mismatch');
    }
    await recordPayment(invoice.payment.id,checkout);
  }
  async function recordPayment(paymentId,checkout) {
    const payment=await mp('/v1/payments/' + encodeURIComponent(paymentId)), seller=await merchant();
    if ((payment.external_reference && String(payment.external_reference)!==checkout.id) || String(payment.id) !== String(paymentId) || String(payment.collector_id) !== String(seller.id) ||
      payment.currency_id !== 'BRL' || cents(payment.transaction_amount) !== cents(checkout.amount) ||
      payment.live_mode !== (c.mode === 'production')) throw new PublicError(409,'Pagamento divergente.', 'payment_mismatch');
    const approvedAt=payment.date_approved || null, updatedAt=payment.date_last_updated || payment.date_created;
    if (!updatedAt || !Number.isFinite(Date.parse(updatedAt))) throw new PublicError(502,'Pagamento sem data válida.');
    const status=Number(payment.transaction_amount_refunded || 0)>0 ? 'refunded' : payment.status;
    await rpc('sam22_record_subscription_payment',{p_checkout:checkout.id,p_payment_id:String(payment.id),
      p_amount:Number(payment.transaction_amount),p_currency:payment.currency_id,p_status:status,p_approved_at:approvedAt,p_updated_at:updatedAt});
  }
  async function sync(checkout) {
    if (!checkout?.mp_preapproval_id) return;
    await acceptPreapproval(await mp('/preapproval/' + encodeURIComponent(checkout.mp_preapproval_id)));
    const invoices=await mp('/authorized_payments/search?preapproval_id=' + encodeURIComponent(checkout.mp_preapproval_id) + '&limit=15&offset=0');
    const recent=(invoices?.results || []).filter(i=>String(i.preapproval_id)===String(checkout.mp_preapproval_id))
      .sort((a,b)=>Date.parse(b.date_created)-Date.parse(a.date_created)).slice(0,3);
    await Promise.all(recent.map(acceptInvoice));
  }
  const currentStripe=uid=>one('sam23_stripe_checkouts','user_id=eq.'+uid+
    '&livemode=eq.true&status=in.(creating,open,complete,trialing,active,past_due,unpaid,incomplete,paused)&order=created_at.desc');
  async function status(jwt,user) {
    const [access,checkout,prior]=await Promise.all([
      rpc('sam22_access_status',{},jwt),
      one('sam22_checkouts','user_id=eq.' + user.id + '&order=created_at.desc'),
      currentStripe(user.id)
    ]);
    const mpActive=checkout && ['creating','pending','authorized','paused'].includes(checkout.status);
    const old=prior&&!mpActive?prior:null;
    const row=old||checkout;
    const out={...access,checkout_ready:ready(c)&&access.billing_provider==='mercadopago'&&!prior,
      payment_mode:c.mode,portal_ready:!!(old?.customer_id&&env.STRIPE_MODE==='production'),
      subscription:row?{status:row.status,amount:row.amount,created_at:row.created_at,
        provider:old?'stripe':'mercadopago',cycle_days:row.consent_version==='mp-30d-v1'?30:null,
        cancel_at_period_end:!!row.cancel_at_period_end}:null};
    if (access.is_owner) {
      const cfg=await one('sam22_platform_settings','id=eq.true');
      out.mp_setup={token_configured:!!c.token&&!/^TEST-/i.test(c.token),webhook_configured:!!c.secret,
        production:c.mode==='production',webhook_url:c.appUrl?c.appUrl+'/.netlify/functions/mercadopago-webhook':null,
        last_webhook_at:cfg?.mp_last_webhook_at,last_simulation_at:cfg?.mp_last_simulation_at};
    }
    return out;
  }
  async function billing(event) {
    if (!['GET','POST'].includes(event.httpMethod)) throw new PublicError(405,'Método não permitido.');
    const {user,jwt}=await authenticate(event);
    if (event.httpMethod==='GET') {
      if(event.queryStringParameters?.action==='admin-users'){
        await requireOwner(user);
        return rpc('sam23_admin_users',{p_search:String(event.queryStringParameters.search||'').slice(0,150),p_offset:Math.max(0,parseInt(event.queryStringParameters.offset)||0)},jwt);
      }
      return status(jwt,user);
    }
    const b=bodyOf(event);
    if(b.action==='referral-settings'||b.action==='referral-paid')throw new PublicError(403,'Indique e ganhe estará disponível em breve.');
    if (b.action==='settings') {
      await requireOwner(user);
      const price=b.monthly_price;
      if (!Number.isFinite(price)||price<1||price>99999||price!==cents(price)/100||typeof b.enabled!=='boolean')
        throw new PublicError(400,'Informe um valor entre R$ 1,00 e R$ 99.999,00 com até duas casas decimais.');
      if(b.enabled&&!ready(c))throw new PublicError(503,'Configure o Access Token e o segredo do webhook de produção na Netlify antes de ativar.');
      const title=String(b.plan_title||'').trim();
      if (!title||title.length>60)throw new PublicError(400,'Informe um título de até 60 caracteres.');
      if (b.cycle_days!==30)throw new PublicError(409,'Atualize o SAM Gestão para editar o plano de 30 dias.');
      if (b.enabled)await merchant();
      await rpc('sam25_configure_mp',{p_owner:user.id,p_price:price,p_enabled:b.enabled,p_title:title});
      return status(jwt,user);
    }
    const settings=await one('sam22_platform_settings','id=eq.true');
    if (b.action==='checkout') {
      if (!settings?.billing_enabled || !settings.monthly_price || settings.billing_provider!=='mercadopago' || !ready(c))
        throw new PublicError(503,'As assinaturas ainda não foram liberadas.');
      const open=await one('sam22_checkouts','user_id=eq.'+user.id+'&status=in.(creating,pending,authorized,paused)&order=created_at.desc');
      const price=Number(open?.amount??settings.monthly_price);
      if (b.accepted!==true || typeof b.expected_price!=='number' || b.expected_price!==price)
        throw new PublicError(400,'Confira o valor e autorize a renovação automática.');
      if (b.cycle_days!==30) throw new PublicError(409,'Atualize o aplicativo ou a página para contratar o plano de 30 dias.');
      if (await one('sam22_owners','user_id=eq.'+user.id))throw new PublicError(403,'O acesso ADM é gratuito.');
      if (await currentStripe(user.id))throw new PublicError(409,'Já existe uma assinatura. Confira a situação e evite cobranças duplicadas.');
      if (open && open.consent_version!=='mp-30d-v1')throw new PublicError(409,'Cancele a autorização anterior antes de mudar de plano.');
      const reservation=await rpc('sam22_reserve_checkout',{p_user:user.id,p_amount:price});
      const checkout=reservation.checkout;
      if (reservation.busy) throw new PublicError(409,'Sua assinatura está sendo preparada. Aguarde um minuto e tente novamente.');
      if (checkout.consent_version!=='mp-30d-v1'||Number(checkout.amount)!==price||checkout.user_id!==user.id)
        throw new PublicError(409,'Atualize a tela e confira o plano antes de continuar.');
      const membership=await rpc('sam22_access_status',{},jwt);
      const until=Math.max(Date.parse(membership.trial_ends_at)||0,Date.parse(membership.paid_until)||0);
      if (checkout.mp_preapproval_id) {
        const existing=await mp('/preapproval/' + encodeURIComponent(checkout.mp_preapproval_id));
        const current=await acceptPreapproval(existing);
        if (current.status === 'authorized') throw new PublicError(409,'Você já possui uma assinatura autorizada. Use Atualizar situação para conferir o pagamento.');
        if (current.status === 'paused') throw new PublicError(409,'Sua assinatura está pausada no Mercado Pago. Cancele a assinatura anterior antes de criar outra.');
        if (current.status !== 'pending' || !validCheckoutURL(current.checkout_url)) throw new PublicError(409,'A situação foi atualizada. Atualize a tela antes de continuar.');
        checkStart(existing,until);
        return {checkout_url:current.checkout_url};
      }
      // Recupera uma criação que tenha sido concluída no provedor antes de uma queda de rede.
      const recovered=await mp('/preapproval/search?external_reference=' + checkout.id + '&limit=5');
      let p=(recovered.results || []).find(p => String(p.external_reference) === checkout.id && p.status !== 'cancelled');
      if (!p) {
        const auto={frequency:30,frequency_type:'days',transaction_amount:Number(checkout.amount),currency_id:'BRL'};
        if (until>Date.now()) {
          if (until-Date.now()<60000) throw new PublicError(409,'O prazo atual termina em instantes. Aguarde um minuto para assinar.');
          auto.start_date=new Date(until).toISOString();
        }
        p=await mp('/preapproval',{method:'POST',headers:{'X-Idempotency-Key':checkout.id},body:JSON.stringify({
          reason:(settings.subscription_title||'SAM Gestão • Plano de 30 dias').slice(0,60),external_reference:checkout.id,payer_email:user.email,
          auto_recurring:auto,back_url:c.appUrl + (b.channel==='android'?'/android/pagamento/':'/?subscription=returned'),status:'pending'
        })});
      }
      await checkPreapproval(p,checkout);
      if (!await acceptPreapproval(p) || p.status!=='pending')throw new PublicError(409,'Confira a situação da assinatura antes de continuar.');
      if (!validCheckoutURL(p.init_point)) throw new PublicError(502,'O Mercado Pago ainda não devolveu o link. Aguarde e tente novamente.');
      checkStart(p,until);
      return {checkout_url:p.init_point};
    }
    if (['sync','cancel','portal'].includes(b.action)) {
      const checkout=await one('sam22_checkouts','user_id=eq.' + user.id + '&order=created_at.desc');
      if ((!checkout || ['failed','cancelled'].includes(checkout.status))&&await currentStripe(user.id)) {
        if(env.STRIPE_MODE!=='production')throw new PublicError(409,'O ADM precisa conferir a configuração da assinatura anterior.');
        const stripe=require('./billing.cjs');
        try {
          const prior=await stripe.createService(env,request).billing(event);
          return b.action==='portal'?prior:status(jwt,user);
        } catch(e){throw new PublicError(409,'Confira sua assinatura anterior com o responsável.');}
      }
      if(b.action==='portal')throw new PublicError(409,'Essa conta não possui assinatura anterior.');
      if (b.action === 'cancel') {
        if (b.confirmed !== true) throw new PublicError(400,'Confirme o cancelamento da renovação.');
        if (checkout?.status==='creating'&&!checkout.mp_preapproval_id) {
          if (Date.now()-Date.parse(checkout.updated_at)<60000) throw new PublicError(409,'Aguarde um minuto para concluir a preparação.');
          const pending=await mp('/preapproval/search?external_reference='+checkout.id+'&limit=5');
          const found=pending.results?.find(p=>p.external_reference===checkout.id&&!['canceled','cancelled'].includes(p.status));
          if (!found) {
            await db('sam22_checkouts?id=eq.'+checkout.id+'&status=eq.creating&mp_preapproval_id=is.null&updated_at=eq.'+encodeURIComponent(checkout.updated_at),
              {method:'PATCH',body:JSON.stringify({status:'cancelled'})});
            return status(jwt,user);
          }
          Object.assign(checkout,await acceptPreapproval(found));
        }
        if (checkout?.mp_preapproval_id && !['cancelled','failed'].includes(checkout.status)) {
          const p=await mp('/preapproval/' + encodeURIComponent(checkout.mp_preapproval_id));
          await checkPreapproval(p,checkout);
          if (!['cancelled','canceled'].includes(p.status)) {
            const stopped=await mp('/preapproval/'+encodeURIComponent(checkout.mp_preapproval_id),{method:'PUT',body:JSON.stringify({status:'cancelled'})});
            await checkPreapproval(stopped,checkout);
            if(!['cancelled','canceled'].includes(stopped.status)) throw new PublicError(409,'Cancelamento ainda não confirmado.');
            await acceptPreapproval(stopped);
          } else await acceptPreapproval(p);
          return status(jwt,user);
        }
      }
      await sync(checkout);
      return status(jwt,user);
    }
    throw new PublicError(400,'Ação inválida.');
  }
  async function webhook(event) {
    if (event.httpMethod !== 'POST') throw new PublicError(405,'Método não permitido.');
    if (!verifySignature(event,c.secret)) throw new PublicError(401,'Notificação sem assinatura válida.','invalid_signature');
    const b=bodyOf(event), q=event.queryStringParameters || {}, id=q['data.id'], type=q.type || b.type;
    if (b.data?.id != null && String(b.data.id).toLowerCase() !== id.toLowerCase()) throw new PublicError(400,'Notificação divergente.');
    if (q.type && b.type && q.type !== b.type) throw new PublicError(400,'Tópico divergente.');
    if (!['subscription_preapproval','subscription_authorized_payment','payment'].includes(type)) return {received:true,ignored:true};
    const mark=key=>db('sam22_platform_settings?id=eq.true',{method:'PATCH',body:JSON.stringify({[key]:new Date().toISOString()})});
    if (b.live_mode===false) {
      await mark('mp_last_simulation_at');
      return {received:true,simulation:true};
    }
    if (type === 'subscription_preapproval' || type==='subscription_authorized_payment') {
      const isSub=type==='subscription_preapproval';
      const resource=await mp((isSub?'/preapproval/':'/authorized_payments/')+encodeURIComponent(id));
      if (String(resource?.id).toLowerCase()!==id.toLowerCase())throw new PublicError(409,'Identificador divergente.');
      if(isSub)await acceptPreapproval(resource);else await acceptInvoice(resource);
    }
    else if (type === 'payment') {
      const invoices=await mp('/authorized_payments/search?payment_id=' + encodeURIComponent(id) + '&limit=15');
      const item=(invoices.results||[]).find(i=>String(i.payment?.id)===id);
      if(item)await acceptInvoice(item);
      else {
        // Alguns estornos chegam quando a busca de cobranças já não lista o pagamento.
        // Só volte a consultar pagamentos que já tiveram seu vínculo validado.
        const bound=await one('sam22_subscription_payments','mp_payment_id=eq.'+encodeURIComponent(id));
        if(bound){
          const checkout=await one('sam22_checkouts','id=eq.'+encodeURIComponent(bound.checkout_id));
          if(checkout && checkout.user_id===bound.user_id)await recordPayment(id,checkout);
        }
      }
    }
    await mark('mp_last_webhook_at');
    return {received:true};
  }
  return {billing,webhook};
}
function validCheckoutURL(value) {
  try { const u=new URL(value); return u.protocol === 'https:' && !u.port && !u.username && !u.password &&
    (u.hostname === 'www.mercadopago.com.br' || u.hostname === 'mercadopago.com.br'); } catch { return false; }
}
function makeHandler(action, env = process.env, request = global.fetch) {
  return async event => {
    if(action==='webhook'&&event.httpMethod==='GET')return json(200,{service:'SAM Gestão',version:'2.3.1',method:'POST'});
    try { return json(200,await createService(env,request)[action](event)); }
    catch (error) {
      console.error('billing_event',{action,code:error.code || 'internal_error'});
      return json(error instanceof PublicError ? error.status : 500,{error:error instanceof PublicError ? error.message : 'Não foi possível concluir. Tente novamente.'});
    }
  };
}
module.exports={makeHandler,verifySignature,validCheckoutURL,createService,PublicError};
