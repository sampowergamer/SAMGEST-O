/* A API confere o ADM em toda leitura ou alteração das credenciais. */
(()=>{
  'use strict';
  let uid=null,page='',snapshot=null,epoch=0,busy=false,refreshAccess,checkTimer,bound=false;
  const visible=()=>uid&&page==='assinatura'&&session?.user?.id===uid;
  const date=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'';
  const set=(id,text,level='')=>{const el=$(id);el.textContent=text;el.dataset.state=level;};
  function erase(){for(const id of ['mpAccessToken','mpSecret','mpService'])$(id).value='';}
  function clear(){
    epoch++;clearTimeout(checkTimer);busy=false;snapshot=null;erase();
    ['mpResult','mpDbResult','mpVerified','mpLastEvent','mpCopyMsg','mpSetupMsg'].forEach(id=>set(id,''));
    $('mpSetupMsg').classList.add('hidden');
    $('mpDatabase').open=false;
    for(const id of ['mpDB','mpAccount','mpProof','mpBadge'])set(id,'Consultando…');
    controls();
  }
  function controls(){
    for(const id of ['mpCheck','mpSave','mpSaveDb'])$(id).disabled=busy||!snapshot;
    $('mpRefresh').disabled=busy;
    for(const id of ['mpAccessToken','mpSecret','mpService'])$(id).disabled=busy;
  }
  function render(a){
    snapshot=a;
    const ok=a.service_ok,known=a.token_present&&a.secret_present,verified=!!a.verified_at;
    set('mpDB',ok?'Conectado':'Revisar chave',ok?'ok':'attention');
    set('mpAccount',a.seller?'Conta '+a.seller:a.token_present?'Token cadastrado':'Falta o token',a.seller?'ok':'attention');
    set('mpProof',verified?'Confirmado':a.secret_present?'Aguardando evento':'Falta a assinatura',verified?'ok':'attention');
    set('mpBadge',!ok||!known?'Configuração pendente':verified?'Webhook confirmado':a.checked_at?'Conta verificada':'Verifique a conta',ok&&a.checked_at?'ok':'attention');
    $('mpWebhook').value=a.webhook_url;
    $('mpSetupMsg').classList.add('hidden');
    set('mpDbText',ok?'A chave de servidor funciona. Preencha o campo somente se quiser trocá-la.':a.service_issue||'Confira a chave de servidor do Supabase.',ok?'':'attention');
    if(!ok)$('mpDatabase').open=true;
    $('mpAccessToken').placeholder=a.token_present?'Salvo · cole para trocar':'Access Token de produção';
    $('mpSecret').placeholder=a.secret_present?'Salva · cole para trocar':'Copie de Webhooks';
    set('mpVerified',a.checked_at?'Conta e acesso a assinaturas verificados em '+date(a.checked_at)+'.':'Só verificar consulta a conta sem salvar ou ativar vendas.');
    const history=a.last_webhook_at?'Último evento real recebido em '+date(a.last_webhook_at)+'. ':'';
    set('mpLastEvent',history+(verified?'Assinatura da notificação confirmada.':a.secret_present?'Aguardando o primeiro evento real assinado com a configuração atual.':'Salve a assinatura secreta da mesma aplicação para receber os eventos.'),verified?'ok':'');
    controls();
  }
  async function action(name,quiet=false){
    if(!visible()||busy||(name!=='status'&&!snapshot))return;
    const editing=['mpAccessToken','mpSecret','mpService'].some(id=>$(id).value.trim());
    if(quiet&&editing)return;
    const dbOnly=name==='service',read=name==='status',write=dbOnly||name==='save';
    const target=dbOnly?'mpDbResult':'mpResult';
    if(write){
      const prompt=dbOnly?'Verificar e salvar a chave de servidor para o SAM Gestão?':
        'Verificar a conta e salvar os dados de produção? As alterações passam a valer agora no site e no app. O preço e a ativação do plano permanecem como estão.';
      if(!window.confirm(prompt))return;
    }
    const id=epoch;
    const payload={action:name,revision:snapshot?.revision};
    if(!read)payload.service_key=$('mpService').value.trim();
    if(!read&&!dbOnly){
      payload.access_token=$('mpAccessToken').value.trim();
      payload.webhook_secret=$('mpSecret').value.trim();
    }
    busy=true;
    if(!quiet){
      controls();
      set(target,read?'Consultando conexão…':dbOnly?'Conferindo o Supabase…':'Consultando a conta e as assinaturas no Mercado Pago…');
    }
    try{
      const result=await window.SamApi.panel(payload);
      if(id!==epoch||!visible())return;
      if(name==='verify'){
        set(target,'Conta '+result.seller+' e acesso às assinaturas confirmados. Nenhum dado foi salvo.','ok');
        return;
      }
      const wasConfirmed=snapshot?.verified_at;
      render(result);
      if(write){
        $('mpService').value='';
        $('mpDatabase').open=false;
        if(dbOnly)set('mpResult','Chave de servidor verificada e salva.','ok');
        else {
          erase();
          set(target,'Conta '+result.seller+' verificada. Credenciais salvas. Para mudar a cobrança, use Editar plano.','ok');
        }
        set('mpDbResult','');msg('subscriptionMsg','');msg('ownerBillingMsg','');
        await refreshAccess();
      }else if(!wasConfirmed&&result.verified_at&&quiet){
        set(target,'Uma notificação real do SAM Gestão confirmou o webhook.','ok');
      }else if(!quiet)set(target,'');
    }catch(e){
      if(id!==epoch||!visible())return;
      if(read){
        set('mpSetupMsg',e.message,'error');$('mpSetupMsg').classList.remove('hidden');
        if(!snapshot){set('mpBadge','Sem conexão','attention');for(const el of ['mpDB','mpAccount','mpProof'])set(el,'Indisponível','attention');}
        if(!quiet)set(target,'');
      }else{
        if(['database_key','missing_database_config'].includes(e.code))$('mpDatabase').open=true;
        if(e.code==='configuration_changed')snapshot=null;
        set(target,e.message,'error');
      }
    }finally{
      if(id===epoch){busy=false;controls();}
    }
  }
  function later(){
    clearTimeout(checkTimer);
    if(!visible())return;
    checkTimer=setTimeout(async()=>{
      if(!visible())return;
      if(!document.hidden&&snapshot?.service_ok&&snapshot?.secret_present&&!busy)await action('status',true);
      later();
    },60000);
  }
  function start(){
    if(!visible()||!bound)return;
    $('mpWebhook').value=location.origin+'/.netlify/functions/mercadopago-webhook';
    action('status');later();
  }
  function focus(){
    requestAnimationFrame(()=>$('mpPanel').scrollIntoView({block:'start'}));
  }
  function bind(refresh){
    if(bound)return;bound=true;refreshAccess=refresh;
    $('mpSaveDb').onclick=()=>action('service');
    $('mpCheck').onclick=()=>action('verify');
    $('mpSave').onclick=()=>action('save');
    $('mpRefresh').onclick=()=>action('status');
    $('goToMp').onclick=focus;
    $('mpPlan').onclick=()=>$('ownerBillingPanel').scrollIntoView({block:'start'});
    window.addEventListener('pagehide',clear);
    window.addEventListener('pageshow',e=>{if(e.persisted)start();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&visible()&&snapshot&&!busy)action('status',true);});
  }
  function onOwner(owner,id){
    const next=owner?id:null;
    if(uid===next)return;
    clear();uid=next;start();
  }
  function onPage(next){
    if(page===next)return;
    if(page==='assinatura')clear();
    page=next;start();
  }
  window.SamPayments={bind,onOwner,onPage,clear,focus};
})();
