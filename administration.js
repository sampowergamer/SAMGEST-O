/* Administração e indicações do SAM GESTÃO 2.2.1. Dados financeiros principais preservados. */
(()=>{'use strict';let access=null,bound=false,offset=0,total=0;
 try{const code=new URLSearchParams(location.search).get('ref');if(/^[a-f0-9]{16}$/i.test(code||''))localStorage.setItem('sam-referral',code.toLowerCase());}catch{}
 function bind(){if(bound)return;bound=true;
  document.querySelector('main').insertAdjacentHTML('beforeend',`
  <section id="administracao" class="page hidden"><div class="section-intro"><h2>Administração</h2><p>Sua conta principal é gratuita. Sua gestão de pacotes continua nas telas habituais.</p></div>
   <article class="panel"><div class="panel-head"><h3>Mercado Pago</h3><button id="manageMp">Editar plano e webhook</button></div><p class="muted">Preço por 30 dias, ativação e notificações de pagamento.</p></article>
   <article class="panel"><div class="panel-head"><h3>Usuários cadastrados</h3><span id="adminUserCount" class="pill"></span></div><div class="action-row form-panel"><input id="adminUserSearch" type="search" placeholder="Buscar e-mail" aria-label="Buscar usuário por e-mail" maxlength="150"><button id="adminSearchBtn">Buscar</button></div><p id="adminUsersMsg" class="message" role="status"></p><div class="table-wrap"><table><thead><tr><th>Usuário</th><th>E-mail</th><th>Cadastro</th><th>Teste até</th><th>Pago até</th><th>Acesso</th></tr></thead><tbody id="adminUserRows"></tbody></table></div><div class="action-row"><button id="adminPrev" class="secondary">Anterior</button><button id="adminNext" class="secondary">Próxima página</button></div></article>
   <article class="panel form-panel"><h3 id="referralAdminTitle">Indique e ganhe — configuração</h3><p>Uma recompensa por novo usuário indicado, após a primeira cobrança paga e confirmada. Cada indicação guarda o valor vigente no cadastro.</p><label for="referralTitle">Título do programa</label><input id="referralTitle" maxlength="80" placeholder="Título que você quiser mostrar"><label for="referralReward">Recompensa por indicação (R$)</label><input id="referralReward" type="number" min="0" max="99999" step="0.01"><label class="check-line"><input id="referralEnabled" type="checkbox"> Ativar o programa</label><button id="saveReferralSettings">Salvar programa</button><p id="referralAdminMsg" class="message" role="status"></p><div class="notice">O painel acompanha recompensas. Você realiza o pagamento ao indicador e depois registra a quitação aqui. O sistema não faz transferências automáticas.</div></article>
   <article class="panel"><h3>Recompensas das indicações</h3><p class="muted">Estornos e disputas invalidam recompensas pendentes; pagamentos já registrados ficam para revisão.</p><div class="table-wrap"><table><thead><tr><th>Indicador</th><th>Indicado</th><th>Valor</th><th>Situação</th><th>Ação</th></tr></thead><tbody id="adminReferralRows"></tbody></table></div></article>
  </section>
  <section id="indicacoes" class="page hidden"><div class="section-intro"><button class="secondary" data-ref-back>← Configurações</button><h2 id="referralPageTitle">Indique e ganhe</h2><p>Convide novos usuários e acompanhe suas indicações.</p></div><article class="panel form-panel"><p id="referralOffer"></p><label for="referralLink">Seu link de indicação</label><input id="referralLink" readonly><div class="action-row"><button id="copyReferral">Copiar link</button><button id="refreshReferrals" class="secondary">Atualizar</button></div><p id="referralMsg" class="message" role="status"></p><div class="stats compact"><article class="stat"><span>Cadastros indicados</span><strong id="referralCount">0</strong></article><article class="stat"><span>Aguardando pagamento do ADM</span><strong id="referralPending">R$ 0,00</strong></article><article class="stat"><span>Pagamentos registrados</span><strong id="referralPaid">R$ 0,00</strong></article></div><p class="muted">O indicado precisa ser uma nova conta cadastrada pelo seu link. Uma recompensa é registrada após a primeira cobrança confirmada. Não há recompensa por indicar a si mesmo.</p></article></section>`);
  $('manageMp').onclick=()=>showPage('assinatura');
  $('openReferrals').onclick=()=>showPage('indicacoes');document.querySelector('[data-ref-back]').onclick=()=>showPage('configuracoes');
  $('adminSearchBtn').onclick=()=>{offset=0;loadUsers();};$('adminPrev').onclick=()=>{offset=Math.max(0,offset-50);loadUsers();};$('adminNext').onclick=()=>{offset+=50;loadUsers();};
  $('saveReferralSettings').onclick=async()=>{try{await api({action:'referral-settings',enabled:$('referralEnabled').checked,reward:Number($('referralReward').value),title:$('referralTitle').value.trim()});msg('referralAdminMsg','Programa atualizado. Valores já prometidos ficam preservados.');await loadReferrals();}catch(e){msg('referralAdminMsg',e.message);}};
  $('refreshReferrals').onclick=loadReferrals;
  $('copyReferral').onclick=async()=>{try{await navigator.clipboard.writeText($('referralLink').value);msg('referralMsg','Link copiado. Compartilhe com quem quiser convidar.');}catch{$('referralLink').select();msg('referralMsg','Selecione e copie o link acima.');}};
  $('adminReferralRows').onclick=async e=>{const b=e.target.closest('[data-pay-referral]');if(!b||b.disabled)return;
   if(!confirm('Você já pagou esta recompensa ao indicador? Esta ação registra a quitação e não transfere dinheiro.'))return;
   b.disabled=true;try{await api({action:'referral-paid',reward_id:b.dataset.payReferral});await loadReferrals();}catch(error){msg('referralAdminMsg',error.message);b.disabled=false;}};
 }
 async function api(body,query=''){
  const {data}=await db.auth.getSession();if(!data.session)throw new Error('Entre novamente na sua conta.');
  const r=await fetch('/.netlify/functions/billing'+query,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+data.session.access_token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store'});
  let result;try{result=await r.json();}catch{throw new Error('O painel está aguardando a configuração do servidor.');}
  if(!r.ok)throw new Error(result.error||'Não foi possível concluir.');return result;
 }
 async function loadUsers(){if(!access?.is_owner)return;
  try{msg('adminUsersMsg','Consultando…');const r=await api(null,'?action=admin-users&search='+encodeURIComponent($('adminUserSearch').value)+'&offset='+offset);total=r.total;
   $('adminUserCount').textContent=total+' contas';$('adminUserRows').innerHTML=r.users.map(u=>`<tr><td>${esc(u.full_name)}</td><td>${esc(u.email)}</td><td>${date(u.created_at)}</td><td>${date(u.trial_ends_at)}</td><td>${date(u.paid_until)}</td><td>${u.is_owner?'ADM · gratuito':u.can_write?'Liberado':'Consulta · renovar'}</td></tr>`).join('')||emptyRow(6);
   $('adminPrev').disabled=offset===0;$('adminNext').disabled=offset+50>=total;msg('adminUsersMsg','Usuários consultados. Os lançamentos pessoais permanecem nas áreas da sua conta.');
  }catch(e){msg('adminUsersMsg',e.message);}
 }
 function date(v){return v?new Date(v).toLocaleDateString('pt-BR'):'—';}
 async function loadReferrals(){
  try{const {data,error}=await db.rpc('sam23_referral_overview');if(error)throw error;
   const title=data.title||'Indique e ganhe';$('referralPageTitle').textContent=title;$('referralSettingsTitle').textContent=title;$('referralAdminTitle').textContent=title+' — configuração';
   if(!$('indicacoes').classList.contains('hidden'))$('pageTitle').textContent=title;
   $('referralLink').value=location.origin+location.pathname+'?ref='+data.code;$('copyReferral').disabled=!data.enabled;
   $('referralOffer').textContent=data.enabled?`Receba ${money(data.reward)} por novo usuário indicado que confirmar a primeira cobrança. O pagamento da recompensa é administrado pelo responsável.`:'O programa está aguardando ativação pelo administrador.';
   $('referralCount').textContent=data.invited_count;$('referralPending').textContent=money(data.pending_total);$('referralPaid').textContent=money(data.paid_total);
   if(data.is_owner){$('referralTitle').value=title;$('referralEnabled').checked=data.enabled;$('referralReward').value=data.reward;
    const labels={pending:'Pendente',paid:'Pago',void:'Invalidada',review:'Revisar'};
    $('adminReferralRows').innerHTML=(data.admin_rewards||[]).map(r=>`<tr><td>${esc(r.inviter_email)}</td><td>${esc(r.invitee_email)}</td><td>${money(r.amount)}</td><td>${labels[r.status]||esc(r.status)}</td><td>${r.status==='pending'?`<button class="secondary" data-pay-referral="${esc(r.id)}">Registrar pagamento feito</button>`:'—'}</td></tr>`).join('')||emptyRow(5);
   }
  }catch{msg('referralMsg','As indicações estão aguardando a conclusão da atualização.');}
 }
 function onAccess(a){bind();access=a;$('adminNavBtn').classList.toggle('hidden',!a.is_owner);}
 async function onEntered(){bind();try{const code=localStorage.getItem('sam-referral');if(code){const {error}=await db.rpc('sam23_claim_referral',{p_code:code});if(!error)localStorage.removeItem('sam-referral');}}catch{}}
 function onPage(page){bind();if(page==='administracao'&&access?.is_owner){loadUsers();loadReferrals();}if(page==='indicacoes')loadReferrals();}
 window.Sam23={onAccess,onEntered,onPage};
})();
