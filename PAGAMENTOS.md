# Mercado Pago — instalação e testes

A integração usa Checkout Bricks (Payment Brick e Status Screen Brick) e a API REST `/v1/payments` via `fetch` do Node 22+, sem dependência adicional. Os métodos habilitados no Brick são Pix, crédito e boleto. Não há carteira de cartões salva. O valor vem do PostgreSQL, não do navegador. O checkout fica indisponível até configurar o gateway; não há fallback que simule aprovação.

## 1. Banco de dados

Faça backup. Use um banco de teste separado do banco de produção (as reservas debitam o estoque de verdade dentro do banco conectado). Se o banco já tem as migrações anteriores, execute apenas:

```bash
psql -U postgres -d malbidoll -v ON_ERROR_STOP=1 -f config/pagamentosMercadoPago.sql
```

Ajuste usuário, nome, host e conexão. Use o proprietário das tabelas ou um administrador autorizado. Para uma instalação nova, execute `schema.sql` e `migrations.sql` conforme a instalação original (a migração de pagamentos já foi anexada ao final). Se o proprietário não for o usuário da aplicação, conceda acesso às novas tabelas, por exemplo como proprietário:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON pagamentos, reembolsos_financeiros TO malbidoll;
```

Os pedidos anteriores recebem `pagamento_ambiente='legado'`, são identificados como demonstrações e não contam como receita real. Não podem receber estorno real. A produção de novos pedidos exige pagamento confirmado no ambiente configurado. Não importe `malbidoll.backup` sobre o banco ativo.

## 2. Aplicação e credenciais

1. Abra https://www.mercadopago.com.br/developers/panel/app e crie uma aplicação Checkout Bricks (pagamentos online).
2. Selecione **Teste** no painel. Use as credenciais e o ID da conta vendedora de teste correspondentes (Credenciais → Teste → Conta de teste → User ID). Não utilize credenciais de produção com a variável `teste`: o prefixo não é uma garantia do ambiente. Confira no painel. Use apenas contas/cartões de teste.
3. Acrescente ao seu `.env` existente (não o substitua):

```dotenv
PAGAMENTOS_AMBIENTE=teste
MP_ATIVAR_PRODUCAO=nao
MP_PUBLIC_KEY=
MP_ACCESS_TOKEN=
MP_WEBHOOK_SECRET=
MP_COLLECTOR_ID=
APP_URL=https://seu-dominio-publico
```

`PAGAMENTOS_AMBIENTE` é obrigatório; remova a variável antiga `MP_ENVIRONMENT` para evitar conflitos. `MP_COLLECTOR_ID` é o ID numérico do recebedor associado à credencial (a API autenticada `GET /users/me` retorna `id`). O segredo é a assinatura Webhook do painel. `APP_URL` deve ser HTTPS, sem caminho. No desenvolvimento local, use um túnel HTTPS para a porta 3000. Na Vercel, adicione as variáveis nas configurações do projeto e redeploy. Não exponha Access Token e segredo no frontend/GitHub.

4. Configure notificações Webhooks de **Pagamentos** no painel, URL `https://seu-dominio-publico/webhooks/mercadopago` (ambiente correspondente), copie a assinatura secreta. O endpoint não usa login/CSRF; valida HMAC e consulta a API. Use o teste do painel para validar a recepção; eventos de teste podem não ser entregues automaticamente, portanto valide também a consulta de status. O simulador pode usar um ID fictício sem transação correspondente.
5. Instale dependências com `npm ci`. Execute `npm run pagamentos:verificar` para conferir as variáveis, a autenticação e as colunas/permissões principais do PostgreSQL. O comando não cria cobranças nem altera o banco. Depois execute `npm start`. A aplicação usa Node 22+.

## 3. Testes de aceitação (ambiente de teste)

- Cadastre uma boneca pronta com estoque preenchido (NULL não permite venda), prepare o carrinho, escolha endereço/frete, continue. Um pedido pendente é criado, com reserva de estoque; duplo clique não gera um segundo pedido.
- Faça o Pix de teste conforme as opções disponíveis no painel; veja QR e código no Status Screen Brick. Confira pagamento no gateway e atualização por Webhook ou botão Atualizar status.
- Use os [cartões oficiais de teste](https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/integration-test/test-cards) para aprovação e recusa. Teste boleto. A disponibilidade de cada método depende da conta/configuração. O código não coleta PAN ou CVV.
- Confirme que o pedido pendente não está em produção. Teste clique duplicado no pagamento, refresh, retorno após fechar a página e falha temporária do servidor. Em falha de comunicação, a tentativa fica bloqueada até conciliar (evita nova cobrança incerta).
- Depois de pagamento aprovado, solicite reembolso pelo atendimento; aprove em Pagamentos. O estorno integral é solicitado pela API e o estado concluído só é registrado após confirmação. Em falha, use Sincronizar e, se necessário, a mesma solicitação (mesma chave idempotente). Não repita manualmente uma devolução fora do sistema sem conciliar.
- Teste cancelamento do pedido ainda não pago sem cobrança ativa; estoque é restituído. Uma cobrança ativa não pode ser cancelada pelo cliente localmente. Pix tem validade solicitada de 30 minutos; boleto segue regras do gateway. Se houver pagamento pendente, não libere estoque até o estado terminal ser confirmado.
- Reenvie a mesma notificação válida; confirme que não há duplicação de transações/histórico. Teste HMAC inválido e conta/valor divergentes.

## 4. Conciliação

Além dos webhooks, existe sincronização manual para cliente/admin e a rotina:

```bash
npm run pagamentos:conciliar
```

Execute periodicamente em uma máquina/serviço com acesso ao mesmo banco e credenciais. A rotina consulta tentativas em aberto e reembolsos pendentes, e cancela pedidos abandonados há 24h quando não existir cobrança ativa, liberando as reservas. Não há timer in-process nem cron Vercel habilitado automaticamente. Em caso de tentativa sem ID e sem resultado na pesquisa, não é possível provar que não houve cobrança: mantenha bloqueada e investigue no painel. Nunca force status pago ou reembolsado manualmente. Consulte o administrador do gateway se a referência não puder ser reconciliada.

## 5. Antes de produção

Esta entrega implementa a base, mas não valida uma transação externa de ponta a ponta. Revise os testes de integração reais, regras de estoque, direitos de cancelamento/devolução e os requisitos de segurança/compliance do gateway. Em particular, validar fluxos de 3DS/contestação e falhas concorrentes com o banco real; pagamentos parcialmente estornados fora do sistema são sinalizados como contestação para revisão. Não há 3DS dedicado, reembolso parcial, e-mails transacionais, congelamento integral dos SVGs ou conciliação de liquidação bancária nesta versão. Receita aprovada é o valor bruto de pedidos atualmente pagos, não o saldo liberado; taxa e líquido retornados pela API aparecem nas tentativas. Reembolso não repõe estoque automaticamente. A disponibilidade de boleto e Pix de teste deve ser confirmada no painel. A reserva é descontada do estoque disponível; ao editar estoque, informe a quantidade disponível, não incluindo reservas.

Somente após homologar a integração, use banco de produção, credenciais/segredo/ID de produção e configure `PAGAMENTOS_AMBIENTE=producao`, `MP_ATIVAR_PRODUCAO=sim`. Não troque credenciais de uma instalação que ainda tem transações pendentes sem manter o ambiente de teste disponível para reconciliação.

Documentação oficial: https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/overview
