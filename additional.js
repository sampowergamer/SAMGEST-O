/* SAM GESTÃO 2.2 — controles opcionais, apresentação da atualização e assinatura. */
(() => {
  'use strict';
  const state={access:null,preferences:{enabled:false,morning_rate:4,afternoon_rate:4,morning_mode:'per_package',afternoon_mode:'per_package'},
    loads:[],fuel:[],closings:[],uid:null,timer:null,bound:false,loading:0,lastFocus:null};
  const fullDate=value=>value?new Date(value).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'a definir';
  const number=value=>Number.isFinite(Number(value))?Number(value):0;
  const period=()=>({start:$('additionalStart').value,end:$('additionalEnd').value});
  const fail=(result)=>{if(result.error)throw new Error(result.error.message);return result.data;};
  const currentHalf=()=>new Date().getDate()<=15?1:2;
  function setHalf(half){
    const month=$('additionalMonth').value||today().slice(0,7), [year,m]=month.split('-').map(Number);
    $('additionalStart').value=month+(half===1?'-01':'-16');
    $('additionalEnd').value=month+'-'+(half===1?'15':String(new Date(year,m,0).getDate()));
  }
  function rangeValid(){
    const {start,end}=period(),days=(Date.parse(end+'T12:00:00Z')-Date.parse(start+'T12:00:00Z'))/86400000;
    if(!start||!end||!Number.isFinite(days)||days<0||days>31)throw new Error('Escolha um período de até 32 dias, com a data final após a inicial.');
    return {start,end};
  }
  async function busy(id,target,fn){
    const b=$(id);if(b?.dataset.busy)return;
    if(b){b.dataset.busy='1';b.disabled=true;}
    try{await fn();}catch(error){msg(target,error.message||'Não foi possível concluir. Tente novamente.');}
    finally{if(b){delete b.dataset.busy;b.disabled=false;}applyWriteState();}
  }
  function bind(){
    if(state.bound)return;state.bound=true;
    ['saveClosing','saveFrozen','saveAdjustment','savePayment','saveRates'].forEach(id=>$(id).dataset.accessWrite='');
    const banner=document.createElement('div');banner.id='membershipBanner';banner.className='membership-banner hidden';banner.setAttribute('role','status');
    banner.innerHTML='<span id="membershipBannerText"></span><button id="membershipBannerButton" class="secondary">Ver assinatura</button>';
    document.querySelector('.topbar').after(banner);
    $('membershipBannerButton').onclick=()=>showPage('assinatura');
    $('additionalMonth').value=today().slice(0,7);setHalf(currentHalf());
    $('loadDate').value=$('fuelDate').value=today();
    $('firstHalf').onclick=()=>{setHalf(1);loadAdditional();};$('secondHalf').onclick=()=>{setHalf(2);loadAdditional();};
    $('refreshAdditional').onclick=()=>loadAdditional();
    $('openAdditional').onclick=()=>showPage('gestao-adicional');
    $('openSubscription').onclick=()=>showPage('assinatura');
    $('saveAdditionalSettings').onclick=savePreferences;
    $('loadShift').onchange=loadDefaults;
    ['loadDelivered','loadRate','loadMode'].forEach(id=>$(id).addEventListener('input',estimateLoad));
    $('loadForm').onsubmit=e=>{e.preventDefault();saveLoad();};
    $('fuelForm').onsubmit=e=>{e.preventDefault();saveFuel();};
    $('additionalLoadRows').onclick=handleRow;$('additionalFuelRows').onclick=handleRow;$('additionalClosingRows').onclick=handleRow;
    $('closeAdditionalPeriod').onclick=closePeriod;$('exportAdditional').onclick=exportAdditional;
    $('replayUpdate').onclick=showRelease;
    $('releaseExplore').onclick=()=>dismissRelease(true);$('releaseContinue').onclick=()=>dismissRelease(false);
    $('releaseModal').addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();dismissRelease(false);return;}
      if(e.key!=='Tab')return;
      const buttons=[...$('releaseModal').querySelectorAll('button:not(:disabled)')];
      if(!buttons.length)return;
      if(e.shiftKey&&document.activeElement===buttons[0]){e.preventDefault();buttons.at(-1).focus();}
      else if(!e.shiftKey&&document.activeElement===buttons.at(-1)){e.preventDefault();buttons[0].focus();}
    });
    $('subscriptionConsent').onchange=renderAccess;
    $('manageSubscription').onclick=()=>busy('manageSubscription','subscriptionMsg',async()=>{const r=await billingRequest({action:'portal'});const u=new URL(r.portal_url);if(u.protocol!=='https:'||u.hostname!=='billing.stripe.com'||u.username||u.password)throw new Error('Portal inválido.');location.assign(u.href);});
    $('subscribeBtn').onclick=subscribe;$('syncSubscription').onclick=syncSubscription;$('cancelSubscription').onclick=cancelSubscription;
    $('saveBillingSettings').onclick=saveBillingSettings;
    ['ownerMonthlyPrice','ownerBillingEnabled','ownerPlanTitle'].forEach(id=>$(id).addEventListener('input',()=>{state.editing=true;}));
    $('copyWebhook').onclick=async()=>{
      try{await navigator.clipboard.writeText($('mpWebhook').value);msg('mpCopyMsg','Endereço copiado.');}
      catch{$('mpWebhook').select();msg('mpCopyMsg','Use a opção Copiar no endereço selecionado.');}
    };
  }
  async function onEntered(){
    bind();if(state.uid===session.user.id){await refreshAccess();return;}
    state.uid=session.user.id;state.access=null;state.editing=false;state.consent=null;
    await Promise.all([loadPreferences(),refreshAccess()]);
    await window.Sam23?.onEntered();
    if(state.timer)clearInterval(state.timer);
    state.timer=setInterval(()=>{if(!document.hidden&&session)refreshAccess(false);},60000);
    if(new URLSearchParams(location.search).get('subscription')==='returned'){
      history.replaceState(null,'',location.pathname+location.hash);state.syncOnReturn=true;showPage('assinatura');state.syncOnReturn=false;await syncSubscription();
    }else if(state.access&&!state.access.release_seen)showRelease();
  }
  async function refreshAccess(withBackend=true){
    if(!db||!session)return;
    try{
      const access=fail(await db.rpc('sam22_access_status'));
      state.access={...state.access,...access};
      if(withBackend){
        try{state.access=await billingRequest();}catch{state.access.checkout_ready=false;}
      }
      renderAccess();applyWriteState();
    }catch{
      state.access=null;applyWriteState();
      msg('subscriptionMsg','A atualização está sendo preparada. O responsável precisa concluir a configuração para disponibilizar as assinaturas.');
    }
  }
  async function billingRequest(body){
    const {data,error}=await db.auth.getSession();if(error||!data.session)throw new Error('Entre novamente na sua conta.');
    const res=await fetch('/.netlify/functions/billing',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+data.session.access_token,...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(25000)});
    let dataOut;try{dataOut=await res.json();}catch{throw new Error('As assinaturas ainda estão sendo configuradas.');}
    if(!res.ok)throw new Error(dataOut.error||'Não foi possível concluir. Tente novamente.');return dataOut;
  }
  function applyWriteState(){
    const allowed=state.access?.can_write===true;
    document.querySelectorAll('[data-access-write],[data-process-lot]').forEach(b=>{
      const additional=['saveLoad','saveFuel'].includes(b.id);
      b.disabled=!allowed||b.dataset.busy==='1'||(additional&&!state.preferences.enabled);
      b.title=!allowed?'Confira sua assinatura para fazer novos lançamentos.':'';
    });
  }
  async function allowWrite(target){
    await refreshAccess(false);
    if(!state.access?.can_write){msg(target,'Confira sua assinatura para fazer novos lançamentos. Seu histórico continua disponível.');return false;}
    return true;
  }
  function membershipLabel(){
    const a=state.access;if(!a)return 'Aguardando configuração';
    if(a.is_owner)return 'Responsável pela plataforma';
    const now=Date.parse(a.server_now);
    if(Date.parse(a.paid_until)>now)return 'Assinatura ativa';
    if(Date.parse(a.trial_ends_at)>now)return 'Período gratuito';
    return a.billing_enabled?'Consulta ao histórico':'Acesso liberado';
  }
  function trialText(){
    const a=state.access;
    if(!a)return 'Consultando seu prazo…';
    if(a.is_owner)return 'Sua conta ADM é gratuita. Novos clientes têm 30 dias grátis.';
    if(!a.trial_ends_at)return 'Você terá 30 dias grátis quando o plano for ativado.';
    const days=Math.max(0,Math.ceil((Date.parse(a.trial_ends_at)-Date.parse(a.server_now))/86400000));
    return days>0?`Restam ${days} dia${days===1?'':'s'} de teste. Seu acesso gratuito termina em ${fullDate(a.trial_ends_at)}.`:
      `Seu teste grátis terminou em ${fullDate(a.trial_ends_at)}.`;
  }
  const openSub=s=>s&&['creating','open','pending','authorized','complete','trialing','active','past_due','unpaid','incomplete','paused'].includes(s.status);
  const offer=a=>Number(openSub(a.subscription)&&!a.is_owner?a.subscription.amount:a.monthly_price);
  function renderAccess(){
    const a=state.access;if(!a)return;
    window.Sam23?.onAccess(a);
    $('rolePill').textContent=a.is_owner?'ADM':'USUÁRIO';
    const sub=a.subscription,open=!!openSub(sub),prior=open&&sub.cycle_days!==30;
    const pending=open&&['creating','pending'].includes(sub.status);
    const price=offer(a),owner=!!a.is_owner,ready=a.checkout_ready&&a.billing_provider==='mercadopago'&&a.cycle_days===30;
    const until=Math.max(Date.parse(a.trial_ends_at)||0,Date.parse(a.paid_until)||0),now=Date.parse(a.server_now);
    const charge=until>now?`A primeira cobrança será a partir de ${fullDate(until)}.`:'A primeira cobrança será na contratação.';
    const signature=JSON.stringify([price,until,a.billing_enabled,a.subscription_title,sub?.status]);
    if(signature!==state.consent){$('subscriptionConsent').checked=false;state.consent=signature;}
    $('planTitle').textContent=a.subscription_title||'SAM Gestão';
    $('planPrice').textContent=price?money(price)+(prior?' por mês':' a cada 30 dias'):'Plano em configuração';
    $('membershipState').textContent=$('settingsMembership').textContent=owner?'ADM gratuito':membershipLabel();
    $('trialDetails').textContent=trialText();
    $('paymentDetails').textContent=owner?(a.billing_enabled?'Cobrança ativa.':'Cobrança desativada.'):
      Date.parse(a.paid_until)>now?`Acesso pago até ${fullDate(a.paid_until)}.`:open&&sub.status==='authorized'?'Renovação autorizada. Aguardando confirmação do pagamento.':
      pending?'Assinatura em andamento. Conclua a autorização no Mercado Pago.':
      sub?.status==='paused'?'Sua renovação está pausada.':sub?.status==='cancelled'?'Renovação cancelada.':'';
    $('planNotice').textContent=owner?'A primeira cobrança ocorre após o teste e exige autorização do cliente.':
      prior?'Você já tem uma assinatura anterior. Cancele a renovação antes de mudar de plano.':
      open&&!pending?'Confira a situação da renovação ou cancele por aqui. Seu prazo atual permanece válido.':
      !a.billing_enabled?'Novas assinaturas ainda não estão disponíveis.':
      !ready?'Pagamento indisponível no momento. Avise o responsável.':'Para autorizar, use no Mercado Pago o mesmo e-mail do SAM Gestão. Cancele a renovação por aqui quando quiser.';
    $('accessExplanation').classList.toggle('hidden',owner);
    const available=!!(ready&&a.billing_enabled&&price&&!owner&&!prior&&(!open||pending));
    $('subscriptionConsentText').textContent=`Autorizo a renovação automática de ${money(price)} a cada 30 dias pelo Mercado Pago. ${charge}`;
    $('subscriptionConsent').closest('label').classList.toggle('hidden',!available);
    $('subscribeBtn').disabled=!available||!$('subscriptionConsent').checked||!!$('subscribeBtn').dataset.busy;
    $('subscribeBtn').classList.toggle('hidden',!available);
    $('subscribeBtn').textContent=pending?'Continuar no Mercado Pago':'Assinar pelo Mercado Pago';
    $('cancelSubscription').classList.toggle('hidden',owner||!open||!!sub?.cancel_at_period_end);
    $('cancelSubscription').textContent=pending?'Cancelar solicitação':'Cancelar renovação';
    $('manageSubscription').classList.toggle('hidden',!a.portal_ready||owner);
    $('ownerBillingPanel').classList.toggle('hidden',!owner);
    $('mpPanel').classList.toggle('hidden',!owner);
    if(owner){
      if(!state.editing){
        $('ownerPlanTitle').value=a.subscription_title||'SAM Gestão';
        $('ownerMonthlyPrice').value=price?price.toFixed(2).replace('.',','):'';
        $('ownerBillingEnabled').checked=!!a.billing_enabled;
      }
      const setup=a.mp_setup;
      const missing=setup?[!setup.token_configured?'Access Token':null,!setup.webhook_configured?'assinatura secreta':null,!setup.production?'modo de produção':null,!setup.webhook_url?'URL do site':null].filter(Boolean):['serviço de cobrança na Netlify'];
      $('mpBadge').textContent=missing.length?'Configuração pendente':'Produção';
      $('mpSetupMsg').textContent=missing.length?'Configure '+missing.join(', ')+'.':'Credenciais presentes no servidor. Confira abaixo se a notificação do Mercado Pago já chegou.';
      $('mpWebhook').value=setup?.webhook_url||location.origin+'/.netlify/functions/mercadopago-webhook';
      $('mpLastEvent').textContent=(setup?.last_webhook_at?'Último evento de produção em '+fullDate(setup.last_webhook_at)+'.':'Nenhum evento de produção confirmado.')+
        (setup?.last_simulation_at?' Última simulação em '+fullDate(setup.last_simulation_at)+'.':'');
    }
    $('membershipBanner').classList.toggle('hidden',owner||!a.billing_enabled);
    $('membershipBannerText').textContent=a.can_write?(Date.parse(a.paid_until)>now?`Assinatura ativa até ${fullDate(a.paid_until)}.`:trialText()):
      'Assine para voltar a fazer lançamentos. Seu histórico continua disponível.';
  }
  function showRelease(){
    if(!state.access)return;
    state.lastFocus=document.activeElement;
    $('releaseTrialText').textContent=trialText();
    $('releasePriceText').textContent=state.access.monthly_price?`O plano custa ${money(state.access.monthly_price)} a cada 30 dias após o teste. A renovação exige autorização do cliente.`:
      'A mensalidade será informada antes da contratação. Você decide se deseja assinar.';
    $('releaseModal').classList.remove('hidden');document.body.classList.add('release-open');
    $('releaseExplore').focus();
  }
  async function dismissRelease(explore){
    if($('releaseContinue').dataset.busy)return;
    await busy('releaseContinue','releaseMsg',async()=>{
      fail(await db.rpc('sam22_mark_release_seen'));state.access.release_seen=true;
      $('releaseModal').classList.add('hidden');document.body.classList.remove('release-open');
      if(explore){showPage('configuracoes');$('additionalConfig').scrollIntoView({block:'start',behavior:'smooth'});$('additionalEnabled').focus({preventScroll:true});}
      else state.lastFocus?.focus?.();
    });
  }
  async function subscribe(){
    if(!$('subscriptionConsent').checked)return;
    await busy('subscribeBtn','subscriptionMsg',async()=>{
      const result=await billingRequest({action:'checkout',channel:'web',accepted:true,cycle_days:30,expected_price:offer(state.access)});
      const url=new URL(result.checkout_url);
      if(url.protocol!=='https:'||!['www.mercadopago.com.br','mercadopago.com.br'].includes(url.hostname)||url.port||url.username||url.password)throw new Error('Link de pagamento inválido.');
      location.assign(url.href);
    });renderAccess();
  }
  async function syncSubscription(){
    await busy('syncSubscription','subscriptionMsg',async()=>{
      msg('subscriptionMsg','Conferindo situação…');state.access=await billingRequest({action:'sync'});renderAccess();
      msg('subscriptionMsg',state.access.can_write?'Situação atualizada. Seu acesso está disponível.':'Aguardando pagamento aprovado.');
    });
  }
  async function cancelSubscription(){
    if(!confirm('Cancelar a renovação? O período gratuito ou já pago permanece disponível até o vencimento.'))return;
    await busy('cancelSubscription','subscriptionMsg',async()=>{
      state.access=await billingRequest({action:'cancel',confirmed:true});renderAccess();
      msg('subscriptionMsg',openSub(state.access.subscription)&&!state.access.subscription.cancel_at_period_end?'Atualize a situação para confirmar o cancelamento.':'Renovação cancelada. O acesso permanece até o vencimento.');
    });
  }
  async function saveBillingSettings(){
    const enabled=$('ownerBillingEnabled').checked,raw=$('ownerMonthlyPrice').value.trim(),price=Number(raw.replace(',','.')),title=$('ownerPlanTitle').value.trim();
    if(!/^\d{1,5}([.,]\d{1,2})?$/.test(raw)||price<1||price>99999)return msg('ownerBillingMsg','Informe um valor entre R$ 1,00 e R$ 99.999,00.');
    if(!title||title.length>60)return msg('ownerBillingMsg','Informe um título de até 60 caracteres.');
    if(enabled&&!state.access.billing_enabled&&!confirm(`Ativar a assinatura de ${money(price)} a cada 30 dias? Contas sem teste anterior recebem 30 dias grátis. A renovação exige autorização.`))return;
    if(!enabled&&state.access.billing_enabled&&!confirm('Suspender novas vendas e liberar todos os lançamentos? As renovações já autorizadas continuam no Mercado Pago.'))return;
    await busy('saveBillingSettings','ownerBillingMsg',async()=>{
      state.access=await billingRequest({action:'settings',monthly_price:price,enabled,plan_title:title,cycle_days:30});state.editing=false;renderAccess();
      msg('ownerBillingMsg','Plano salvo. '+money(price)+' a cada 30 dias para novas contratações.');
    });
  }
  async function loadPreferences(){
    try{
      const pref=fail(await db.from('sam22_additional_settings').select('*').eq('user_id',session.user.id).maybeSingle());
      if(pref)state.preferences=pref;
      $('additionalEnabled').checked=state.preferences.enabled;
      ['morning','afternoon'].forEach(turn=>{$(turn+'Rate').value=state.preferences[turn+'_rate'];$(turn+'Mode').value=state.preferences[turn+'_mode'];});
      loadDefaults();applyWriteState();
    }catch{msg('additionalSettingsMsg','A Gestão adicional será disponibilizada quando a atualização for concluída.');}
  }
  async function savePreferences(){
    await busy('saveAdditionalSettings','additionalSettingsMsg',async()=>{
      if(!await allowWrite('additionalSettingsMsg'))return;
      const p={user_id:session.user.id,enabled:$('additionalEnabled').checked,morning_rate:number($('morningRate').value),
        afternoon_rate:number($('afternoonRate').value),morning_mode:$('morningMode').value,afternoon_mode:$('afternoonMode').value};
      if([p.morning_rate,p.afternoon_rate].some(n=>n<0||n>99999))throw new Error('Informe valores válidos.');
      fail(await db.from('sam22_additional_settings').upsert(p,{onConflict:'user_id'}));state.preferences=p;loadDefaults();
      msg('additionalSettingsMsg',p.enabled?'Gestão adicional ativada. Toque em Abrir Gestão adicional para começar.':'Preferências salvas. O histórico continua disponível para consulta.');
    });
  }
  function loadDefaults(){
    const turn=$('loadShift').value;$('loadRate').value=state.preferences[turn+'_rate'];$('loadMode').value=state.preferences[turn+'_mode'];estimateLoad();
  }
  function estimateLoad(){
    const fixed=$('loadMode').value==='fixed';$('loadRateLabel').textContent=fixed?'Valor total desta carga (R$)':'Valor por pacote entregue (R$)';
    $('loadEstimate').textContent=money(number($('loadRate').value)*(fixed?1:number($('loadDelivered').value)));
  }
  function requestKey(button,payload){
    const signature=JSON.stringify(payload);
    if(button.dataset.signature!==signature){button.dataset.signature=signature;button.dataset.requestKey=crypto.randomUUID();}
    return button.dataset.requestKey;
  }
  async function saveLoad(){
    await busy('saveLoad','loadMsg',async()=>{
      if(!await allowWrite('loadMsg'))return;
      const p={p_date:$('loadDate').value,p_shift:$('loadShift').value,p_received:number($('loadReceived').value),p_delivered:number($('loadDelivered').value),
        p_rate:number($('loadRate').value),p_mode:$('loadMode').value,p_notes:$('loadNotes').value.trim()};
      if(!Number.isInteger(p.p_received)||p.p_received<1||!Number.isInteger(p.p_delivered)||p.p_delivered<0||p.p_delivered>p.p_received)throw new Error('Entregues devem estar entre zero e a quantidade recebida.');
      const b=$('saveLoad');p.p_request_key=requestKey(b,p);fail(await db.rpc('sam22_save_load',p));delete b.dataset.requestKey;delete b.dataset.signature;
      $('loadReceived').value=$('loadDelivered').value=$('loadNotes').value='';estimateLoad();
      msg('loadMsg','Carga registrada com o valor deste lançamento.');await loadAdditional();
    });
  }
  async function saveFuel(){
    await busy('saveFuel','fuelMsg',async()=>{
      if(!await allowWrite('fuelMsg'))return;
      const p={p_date:$('fuelDate').value,p_kind:$('fuelKind').value,p_amount:number($('fuelAmount').value),p_notes:$('fuelNotes').value.trim()};
      if(p.p_amount<=0)throw new Error('Informe um valor maior que zero.');
      const b=$('saveFuel');p.p_request_key=requestKey(b,p);fail(await db.rpc('sam22_save_fuel',p));delete b.dataset.requestKey;delete b.dataset.signature;
      $('fuelAmount').value=$('fuelNotes').value='';msg('fuelMsg','Lançamento de combustível registrado.');await loadAdditional();
    });
  }
  async function loadAdditional(){
    const token=++state.loading;
    try{
      const {start,end}=rangeValid();msg('additionalMsg','Consultando período…');
      const responses=await Promise.all([
        db.rpc('sam22_additional_summary',{p_start:start,p_end:end}),
        db.from('sam22_shift_loads').select('*',{count:'exact'}).eq('user_id',session.user.id).gte('work_date',start).lte('work_date',end).order('work_date',{ascending:false}).order('id').limit(500),
        db.from('sam22_fuel_entries').select('*',{count:'exact'}).eq('user_id',session.user.id).gte('entry_date',start).lte('entry_date',end).order('entry_date',{ascending:false}).order('id').limit(500),
        db.from('sam22_additional_closings').select('*').eq('user_id',session.user.id).lte('start_date',end).gte('end_date',start).order('created_at',{ascending:false}).limit(200)
      ]);
      responses.forEach(fail);if(token!==state.loading)return;
      const summary=responses[0].data;state.loads=responses[1].data;state.fuel=responses[2].data;state.closings=responses[3].data;
      [['morningTotal','morning'],['afternoonTotal','afternoon'],['voucherTotal','voucher'],['expenseTotal','expense'],['additionalBalance','balance'],['fuelBalance','fuel_balance']].forEach(([id,key])=>$(id).textContent=money(summary[key]));
      $('additionalQuantities').textContent=`${summary.received} pacotes recebidos · ${summary.delivered} entregues no período`;
      $('additionalDisabledNotice').classList.toggle('hidden',state.preferences.enabled);
      renderAdditional();
      msg('additionalMsg',responses[1].count>500||responses[2].count>500?'Os totais incluem todo o período. A lista exibe os primeiros 500 registros de cada tipo; o CSV inclui todos.':'Período consultado. Os valores pertencem à Gestão adicional.');
    }catch(error){msg('additionalMsg',error.message||'Não foi possível consultar o período.');}
  }
  function closedDate(date){return state.closings.some(c=>c.status==='closed'&&date>=c.start_date&&date<=c.end_date);}
  function rowAction(kind,row,date){return closedDate(date)?'<span class="pill">Fechado</span>':`<button class="secondary small-action" data-access-write data-delete-kind="${kind}" data-record-id="${esc(row.id)}">Excluir</button>`;}
  function renderAdditional(){
    $('additionalLoadRows').innerHTML=state.loads.map(r=>`<tr><td>${fmt(r.work_date)}</td><td>${r.shift==='morning'?'Manhã':'Tarde'}<small class="row-note">${esc(r.notes)}</small></td><td>${r.received}</td><td>${r.delivered}</td><td>${r.pricing_mode==='fixed'?'Carga':'Pacote'} · ${money(r.rate)}</td><td>${money(r.amount)}</td><td>${rowAction('load',r,r.work_date)}</td></tr>`).join('')||emptyRow(7);
    $('additionalFuelRows').innerHTML=state.fuel.map(r=>`<tr><td>${fmt(r.entry_date)}</td><td>${r.kind==='voucher'?'Vale recebido':'Combustível gasto'}</td><td>${esc(r.notes)}</td><td>${money(r.amount)}</td><td>${rowAction('fuel',r,r.entry_date)}</td></tr>`).join('')||emptyRow(5);
    $('additionalClosingRows').innerHTML=state.closings.map(c=>`<tr><td>${fmt(c.start_date)} a ${fmt(c.end_date)}</td><td>${money(c.summary.production)}</td><td>${money(c.summary.voucher)}</td><td>${money(c.summary.expense)}</td><td>${money(c.summary.balance)}</td><td>${c.status==='closed'?'Fechado':'Reaberto'}</td><td>${c.status==='closed'?`<button class="secondary small-action" data-access-write data-reopen-id="${esc(c.id)}">Reabrir</button>`:'Resumo anterior'}</td></tr>`).join('')||emptyRow(7);
    applyWriteState();
  }
  async function handleRow(event){
    const button=event.target.closest('button');if(!button||button.disabled)return;
    if(!await allowWrite('additionalMsg'))return;
    const reopening=button.dataset.reopenId;
    if(!confirm(reopening?'Reabrir este fechamento para corrigir o período? O resumo anterior será preservado.':'Excluir este lançamento da Gestão adicional?'))return;
    button.disabled=true;
    try{
      fail(await db.rpc(reopening?'sam22_reopen_additional':'sam22_delete_additional',reopening?{p_id:reopening}:{p_kind:button.dataset.deleteKind,p_id:button.dataset.recordId}));
      await loadAdditional();
    }catch(error){msg('additionalMsg',error.message);button.disabled=false;}
  }
  async function closePeriod(){
    let dates;try{dates=rangeValid();}catch(error){return msg('closingAdditionalMsg',error.message);}
    if(!confirm(`Fechar a Gestão adicional de ${fmt(dates.start)} a ${fmt(dates.end)}? Para novos lançamentos nessas datas, será necessário reabrir o período.`))return;
    await busy('closeAdditionalPeriod','closingAdditionalMsg',async()=>{
      if(!await allowWrite('closingAdditionalMsg'))return;
      fail(await db.rpc('sam22_close_additional',{p_start:dates.start,p_end:dates.end}));
      msg('closingAdditionalMsg','Fechamento salvo. O resumo e as datas do período estão protegidos.');await loadAdditional();
    });
  }
  async function allRows(table,dateField,start,end){
    const result=[];
    for(let offset=0;;offset+=1000){
      const rows=fail(await db.from(table).select('*').eq('user_id',session.user.id).gte(dateField,start).lte(dateField,end).order(dateField).order('id').range(offset,offset+999));
      result.push(...rows);if(rows.length<1000)break;
    }return result;
  }
  const csvCell=value=>{
    let text=String(value??'');if(typeof value==='string'&&/^[=+@\-\t\r]/.test(text))text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  async function exportAdditional(){
    await busy('exportAdditional','closingAdditionalMsg',async()=>{
      const {start,end}=rangeValid();
      const [loads,fuel,summary]=await Promise.all([allRows('sam22_shift_loads','work_date',start,end),allRows('sam22_fuel_entries','entry_date',start,end),db.rpc('sam22_additional_summary',{p_start:start,p_end:end}).then(fail)]);
      const rows=[['SAM GESTÃO 2.2 — Gestão adicional',start,end],['Data','Tipo','Recebidos','Entregues','Forma de cálculo','Tarifa','Valor','Observação'],
        ...loads.map(r=>[r.work_date,r.shift==='morning'?'Carga manhã':'Carga tarde',r.received,r.delivered,r.pricing_mode==='fixed'?'Total da carga':'Por pacote',r.rate,r.amount,r.notes]),
        ...fuel.map(r=>[r.entry_date,r.kind==='voucher'?'Vale combustível':'Combustível gasto','','','','',r.amount,r.notes]),[],
        ['Resumo','Valor'],['Produção manhã',summary.morning],['Produção tarde',summary.afternoon],['Vales',summary.voucher],['Combustível gasto',summary.expense],['Saldo combustível',summary.fuel_balance],['Resultado do período',summary.balance]];
      const blob=new Blob(['\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`sam-gestao-adicional-${start}-${end}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      msg('closingAdditionalMsg','CSV do período preparado.');
    });
  }
  function onPage(page){
    if(page==='gestao-adicional')loadAdditional();
    if(page==='assinatura'&&!state.syncOnReturn)refreshAccess();
    applyWriteState();
  }
  window.Sam22={onEntered,onPage,applyWriteState};
})();
