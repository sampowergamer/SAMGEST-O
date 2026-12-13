# SAM Gestão 2.3.1 • Mercado Pago

**30 dias grátis. Depois, R$ 14,90 a cada 30 dias com renovação automática autorizada pelo cliente.** O valor e o título são editáveis no app Android 1.1.1 e no site. A conta proprietária continua gratuita.

## 1. Atualizar o banco

1. Entre no [SQL Editor do projeto usado pelo SAM Gestão](https://supabase.com/dashboard/project/bmlwbscjjonbhwyvhzmc/sql/new). Confira o projeto e o backup antes da alteração.
2. Abra o arquivo **ATUALIZAR-SAM-Gestao-2.3.1.sql** que acompanha o site, copie tudo e execute uma vez no editor. Esse arquivo reúne as alterações necessárias desde a versão 2.1, incluindo a 2.2.2. Não execute as migrações antigas em seguida.
3. O resultado deve mostrar versão 2.3.1, valor inicial 14.90 e pelo menos uma conta ADM. A primeira instalação mantém as vendas desativadas. Se aparecer zero em contas_adm, confirme o e-mail da conta proprietária que já existia no projeto e execute o instalador novamente. A autorização do ADM é verificada no banco.

A atualização preserva pacotes, lançamentos, indicações, prazos e pagamentos válidos. Reaplicar o instalador mantém o valor escolhido. O mesmo arquivo atende quem já usa a versão 2.3.0. Novas indicações ficam pausadas e **Indique e ganhe** aparece como **Em breve** no site e no aplicativo.

### Login pelo Google

Em [Authentication → URL Configuration](https://supabase.com/dashboard/project/bmlwbscjjonbhwyvhzmc/auth/url-configuration), preserve o endereço `https://samgestaopacoteiros.netlify.app/` em **Site URL** e na lista de destinos permitidos. Em **Redirect URLs**, adicione separadamente os dois endereços do app.

- `https://samgestaopacoteiros.netlify.app/android/voltar/`
- `br.com.samgestao.app://login/callback`

Se o Google já estiver habilitado, conserve as credenciais do provedor. O endereço usado pelo Google Cloud para o Supabase é `https://bmlwbscjjonbhwyvhzmc.supabase.co/auth/v1/callback`. O domínio do site publica a associação do pacote Android em `/.well-known/assetlinks.json`. Os caminhos do aplicativo ficam em `/android/`. Apenas o retorno do login e do pagamento são associados ao app.

Após a publicação, teste **Continuar com Google** no Android 1.1.1 e no próprio site. A entrada iniciada no Android deve voltar ao app. Se o navegador pedir permissão, toque em **Abrir SAM Gestão** e confira **Configurações → Aplicativos → SAM Gestão → Abrir por padrão → Abrir links compatíveis**. O login iniciado no site continua no navegador.

## 2. Configurar a aplicação de produção

Abra [Suas integrações no Mercado Pago](https://www.mercadopago.com.br/developers/panel/app) com a conta que vai receber. Escolha uma aplicação habilitada para Assinaturas. Use o Access Token de produção dessa mesma aplicação.

Copie o endereço abaixo no campo de URL de produção em **Webhooks**. Se a plataforma pedir validação da URL antes de salvá-la, publique o projeto conforme o passo 3, volte a este passo e faça uma nova publicação ao cadastrar o segredo.

```text
https://samgestaopacoteiros.netlify.app/.netlify/functions/mercadopago-webhook
```

Marque **Planos e assinaturas** e **Pagamentos**. Os tópicos usados são `subscription_preapproval`, `subscription_authorized_payment` e `payment`. Salve e obtenha a assinatura secreta desse webhook.

Abra as [variáveis do site na Netlify](https://app.netlify.com/projects/samgestaopacoteiros/configuration/env). Configure o contexto de produção e inclua o escopo Functions, quando disponível.

| Variável privada | Valor a colocar apenas na Netlify |
| --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Chave de servidor do [Supabase do SAM Gestão](https://supabase.com/dashboard/project/bmlwbscjjonbhwyvhzmc/settings/api-keys), do tipo secret ou service_role |
| `MERCADO_PAGO_ACCESS_TOKEN` | Access Token de produção que pertence à conta recebedora |
| `MERCADO_PAGO_WEBHOOK_SECRET` | Assinatura secreta gerada em Webhooks na mesma aplicação |

O pacote já usa `APP_URL=https://samgestaopacoteiros.netlify.app`, `SUPABASE_URL=https://bmlwbscjjonbhwyvhzmc.supabase.co` e `MP_MODE=production`. Confira esses valores caso as variáveis já existam. O config.js contém apenas dados públicos do site atual. Se houver uma variável de build `SUPABASE_ANON_KEY`, ela deve corresponder à chave pública desse mesmo projeto.

**Mantenha as três chaves privadas fora do chat, do GitHub, dos arquivos públicos e do APK.** Se houver assinaturas Stripe em produção, conserve as chaves e o webhook antigos para conciliação e cancelamento. A nova contratação usa o Mercado Pago.

## 3. Publicar a atualização no site existente

Extraia o ZIP do site. No repositório GitHub ligado à Netlify, coloque o conteúdo da pasta na raiz em que ficam index.html, package.json e netlify.toml. Mantenha também as pastas android, netlify/functions, scripts e server. O arquivo android/assetlinks.json contém a identificação pública da assinatura do APK. O build gera a pasta .well-known automaticamente. Publique na branch de produção usada pelo projeto existente. A configuração incluída usa Node 22, comando `npm run build`, diretório público `dist` e funções em `netlify/functions`.

O envio isolado da pasta dist publica somente a interface. Para receber notificações, publique também as funções. Para implantação local com o CLI da Netlify já instalado, na raiz extraída do site, use os comandos a seguir. Ao vincular, escolha o projeto existente **samgestaopacoteiros** e confira o endereço antes da publicação em produção.

```bash
npm ci
npm run check
npm test
npm run test:sql
npm run build
netlify login
netlify link
netlify status
netlify deploy --prod
npm run verificar
```

Se você usar o CLI, atualize também o repositório conectado para que uma publicação posterior preserve as mudanças. Faça novo deploy após mudar qualquer variável de servidor.

## 4. Conferir e ligar a cobrança

1. Abra a [URL do webhook](https://samgestaopacoteiros.netlify.app/.netlify/functions/mercadopago-webhook). Ela deve exibir a versão 2.3.1 e o método POST. Um erro 404 indica que a função ainda não foi publicada. Abrir a URL não gera cobrança.
2. Em **Webhooks** do Mercado Pago, envie uma simulação de Pagamentos e confira o retorno HTTP 200. Uma simulação marcada como teste não concede acesso pago. Se aparecer 401, verifique a assinatura secreta da aplicação, o ambiente e o deploy.
3. Entre no site em **Administração → Editar plano e webhook** ou no app em **Mais → Administração → Mercado Pago**. Toque em **Atualizar situação** ou **Atualizar configuração**. Confira a última simulação, a presença das credenciais e o título. O ADM pode salvar um novo preço com a cobrança desativada.
4. Confira o valor de R$ 14,90, marque **Ativar cobrança pelo Mercado Pago** e toque em **Salvar plano**. A ativação confere a conta recebedora no provedor. Clientes atuais sem teste anterior ganham 30 dias a partir da ativação. Novas contas ganham 30 dias a partir do cadastro com o plano ativo. Reativar preserva prazos antigos.
5. Com uma conta comum, verifique o prazo antes de autorizar qualquer assinatura. A primeira cobrança está programada para depois do teste ou do prazo já pago, o que terminar por último. Se o prazo já terminou, a contratação pode gerar cobrança imediata. A contratação em produção é real. O sistema exige confirmação da data de início pelo Mercado Pago se ainda houver dias gratuitos ou pagos. Se o provedor não confirmar essa data, aguarde o fim do prazo para assinar. Valide a primeira venda no extrato do Mercado Pago e no campo de acesso pago do SAM Gestão.

## Como funciona

- O cliente entra em **Minha assinatura** no menu web ou em **Mais → Minha assinatura** no Android, confere o preço e autoriza a renovação no Mercado Pago com o mesmo e-mail. Ao voltar ao app, pode tocar em **Conferir situação**. No site, use **Atualizar situação**.
- O servidor confere a assinatura HMAC, a referência da conta, o vendedor, o ambiente, o valor em reais e o estado do pagamento. Uma autorização pendente ou o retorno do navegador, por si só, não concedem o período pago.
- A cobrança aprovada concede 30 dias. A repetição da mesma notificação não soma outro período. Estornos, inclusive parciais, e contestações retiram o acesso daquele pagamento e podem colocar recompensas para revisão.
- O botão **Cancelar renovação** mantém o prazo já concedido. Sem novo pagamento após o prazo, o cliente conserva a consulta e a exportação do histórico. O servidor bloqueia novos lançamentos.
- Alterar o preço muda novas contratações. Autorizações em andamento ou confirmadas mantêm o preço original. Desativar a venda no ADM libera os lançamentos e interrompe novas vendas. Renovações existentes continuam até o cancelamento no provedor.
- Ainda é necessário validar a implantação, as credenciais e o primeiro pagamento real na conta recebedora. Os testes locais usam dados simulados e PostgreSQL local.

## Referências oficiais

[Assinatura com autorização no checkout](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments) · [Eventos de assinatura](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/subscription-notifications) · [Variáveis das funções Netlify](https://docs.netlify.com/build/functions/environment-variables/) · [Publicação pelo CLI](https://docs.netlify.com/api-and-cli-guides/cli-guides/get-started-with-cli/)
