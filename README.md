# SAM Gestão 2.3.2 • Recebimentos no painel ADM

Esta atualização é para o site **samgestaopacoteiros** já ligado ao banco 2.3.1. O Android continua usando o mesmo servidor. Os campos de credenciais ficam no painel web, inclusive pelo navegador do celular.

## Publicar uma vez

1. Extraia o ZIP no computador. Abra a pasta até encontrar **index.html**, **package.json** e **netlify.toml** juntos.
2. No repositório GitHub que publica o SAM Gestão, abra a pasta que contém o index.html atual. Clique em **Add file → Upload files**. Arraste todo o conteúdo extraído de uma só vez, incluindo as pastas **android**, **netlify**, **server** e **scripts**. Mantenha os demais arquivos do projeto.
3. Salve na branch de produção habitual. Acompanhe a [publicação na Netlify](https://app.netlify.com/projects/samgestaopacoteiros/deploys). O arquivo netlify.toml define o comando **npm run build**, a pasta pública **dist** e as funções **netlify/functions**. O envio de uma pasta estática pela área de arrastar e soltar deixa o servidor de pagamentos de fora.
4. Quando a publicação terminar, abra a [versão do webhook](https://samgestaopacoteiros.netlify.app/.netlify/functions/mercadopago-webhook). Deve aparecer **2.3.2**. Essa consulta apenas confirma a publicação. Se ainda mostrar a antiga, confira o último deploy publicado e a pasta usada pelo GitHub.
5. Atualize o [SAM Gestão](https://samgestaopacoteiros.netlify.app/) com Ctrl + F5. No celular, recarregue a página.

A atualização dispensa SQL novo para quem já instalou o banco 2.3.1. Preserve o projeto Supabase, o site da Netlify, as variáveis já existentes e os dados das assinaturas anteriores.

## Configurar a conta de produção

1. Entre com sua conta ADM e abra **Administração → Configurar Mercado Pago**.
2. Se o Supabase indicar **Conectado**, conserve a chave. Se aparecer **Revisar chave**, leia a mensagem. Para corrigir uma chave inválida, abra **Conexão com o Supabase** e use **Verificar e salvar chave** com a chave Secret ou service_role do [projeto do SAM Gestão](https://supabase.com/dashboard/project/bmlwbscjjonbhwyvhzmc/settings/api-keys). A chave pública e a senha do banco não servem para essa etapa.
3. Em [Suas integrações](https://www.mercadopago.com.br/developers/panel/app), abra a aplicação de assinaturas da conta brasileira que vai receber. Se precisar do Access Token, escolha **Credenciais → Produção**. O prefixo da chave sozinho não identifica o ambiente.
4. Em **Webhooks**, confira a URL de produção abaixo. Selecione **Pagamentos** e **Planos e assinaturas** e salve. Se isso já estiver certo, conserve a configuração. A assinatura secreta vem da seção Webhooks da mesma aplicação.
5. No SAM, deixe em branco cada valor que já estiver correto. Se precisar, cole o Access Token e a assinatura secreta nos campos protegidos. **Só verificar** consulta a conta e a permissão para ler assinaturas, sem alterar a configuração. **Verificar e salvar** repete a conferência e, em caso de sucesso, grava as chaves para uso imediato. A confirmação da assinatura secreta depende de um evento real posterior.
6. Para abrir as vendas, use **Editar plano**. Confira o preço de R$ 14,90 a cada 30 dias, marque **Ativar cobrança pelo Mercado Pago**, clique em **Salvar plano** e confirme. A publicação e a gravação das chaves, por si sós, não habilitam a cobrança.
7. Quando um cliente autorizar a assinatura no Mercado Pago, confira o painel. **Atualizar conexão** consulta o último registro. A página também confere periodicamente enquanto estiver aberta. A indicação **Webhook confirmado** exige um evento de produção assinado, reconhecido pelo Mercado Pago e vinculado ao SAM. A autorização do cliente é diferente de um pagamento aprovado. Confira o primeiro recebimento no extrato.

**URL de produção**

~~~text
https://samgestaopacoteiros.netlify.app/.netlify/functions/mercadopago-webhook
~~~

## Como trocar uma chave

Volte ao mesmo painel e preencha somente o campo a substituir. A gravação aprovada passa a valer no site e no aplicativo sem publicar outra versão. A troca da assinatura secreta exige copiar o valor correto da mesma aplicação. Uma assinatura incorreta impede a confirmação dos eventos até ser corrigida. Você pode ativar o plano enquanto aguarda o primeiro evento real.

Os clientes novos têm 30 dias grátis com o plano ativo. A renovação exige autorização. A conta responsável é gratuita. Os prazos já concedidos são preservados e mudar o preço vale para novas contratações. Desativar novas vendas não cancela autorizações anteriores.

## Segurança e diagnóstico

- Digite segredos somente no painel HTTPS oficial. Nunca envie chaves no chat, no repositório ou em capturas de tela.
- A sessão do ADM é validada pelo Supabase e pela autorização de proprietário no banco. O site consulta o status sem baixar as chaves salvas. A API reserva a renovação automática da sessão para falhas de autenticação anteriores à operação.
- Os novos valores ficam no armazenamento privado do site na Netlify, cifrados com AES-256-GCM. A chave de cifragem é gerada no servidor e fica em outro armazenamento do mesmo site. Quem controla o código e a hospedagem deve ser de confiança. Preserve ambos os armazenamentos e restrinja o acesso da equipe. Os valores salvos no painel têm prioridade sobre as variáveis originais.
- Se houver uma recusa do Mercado Pago, confira as credenciais de produção, a conta recebedora e a permissão da aplicação para assinaturas. Uma troca de recebedor com assinaturas em andamento pode ser bloqueada para preservar os vínculos.
- Se a conta estiver verificada, mas o webhook ainda aguardar evento, confira a URL, os eventos escolhidos e o histórico de entregas dentro da aplicação do Mercado Pago. Um erro HTTP 401 nesse histórico exige verificar a assinatura, a aplicação e a entrega. O login do ADM é independente da notificação.
- As funções devem estar na publicação principal do domínio original. Para um erro de armazenamento privado, confira o serviço Netlify Blobs e os logs da função mp-admin. Evite compartilhar conteúdo de requisições ou cabeçalhos.

## Conferências técnicas

Com Node.js 22.12 ou superior, execute os comandos abaixo na pasta do projeto. O último consulta a instalação pública e deve ser executado após a publicação.

~~~sh
npm ci
npm run check
npm test
npm run build
npm run verificar
~~~
