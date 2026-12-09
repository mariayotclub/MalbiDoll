> Nota de atualização: as descrições da integração externa abaixo são históricas. O checkout atual utiliza pagamento simulado.

# Revisão geral — Malbi Doll

## Instalação local
1. Faça backup do banco e da pasta atual. Preserve seu `.env` local (não está neste ZIP).
2. Copie os arquivos desta versão sobre o projeto atual ou extraia em uma nova pasta e copie seu `.env` original para ela.
3. Instale as dependências com `npm ci`.
4. Execute `config/migrations.sql` no PostgreSQL com o proprietário das tabelas. Exemplo: `psql -h localhost -U malbidoll -d malbidoll -v ON_ERROR_STOP=1 -f config/migrations.sql`. Ajuste usuário, banco e porta conforme seu `.env`. Se preferir pgAdmin, abra o arquivo no Query Tool do banco correspondente e execute. Caso o usuário não seja proprietário, execute com o proprietário/administrador autorizado. Não execute seed nem restaure o backup para atualizar um banco existente.
5. Execute `npm test` e `npm start`.

## Mudanças
- Carrinho NP: tabela `carrinho_itens`, chave composta por usuário e produto; API autenticada, preços e estoque consultados no servidor. Não existe migração da antiga chave global do navegador, pois ela não identifica o dono. Usuário anônimo precisa entrar na conta. A rota `/carrinho` abre o painel no catálogo.
- Checkout: Payment Brick incorporado em `checkout.ejs`, carregado após escolha do frete. Criação do pedido, reserva de estoque e limpeza do carrinho na mesma transação SQL. Se o pagamento ficar pendente ou recusado, o pedido registrado permanece disponível para consulta/repetição, sem duplicar a reserva. Aprovação redireciona para `/compra/confirmacao?numero=...`. A confirmação inclui número, itens, frete, total e acompanhamento.
- Pagamento: serviço REST, idempotência, validação de conta e assinatura de webhook preservados. O valor submetido pelo Brick é conferido contra o total do servidor. O status financeiro não é inferido a partir do navegador.
- Edição: em detalhes do pedido, rota autenticada de edição dos itens, cores, quantidade, destinatário, endereço e frete, com bloqueio no servidor e indicador persistente após início de produção/separação. Tipo do pedido permanece o original. Para pedido pago, apenas edições de mesmo total são permitidas; não há nova cobrança ou estorno parcial automático. Pagamentos pendentes, contestados, pedidos legados e reembolsos em andamento não são editáveis. Ajustes de estoque NP são transacionais. Os pedidos antigos não possuem histórico completo de retrocessos; a migração deduz o bloqueio a partir do estado e etapa atuais.
- Matérias-primas: Gestão > Estoque > Matérias-primas; cadastro, busca, filtros, edição e exclusão com confirmação. Unidades inteiras em `un`; demais até três casas decimais. Controle de versão evita sobrescrever edição concorrente. A tabela é independente: não calcula automaticamente consumo de matéria-prima em pedidos, pois não há ficha técnica de composição definida. Exclusão respeita restrições de chave estrangeira caso vínculos sejam adicionados futuramente.
- Características: lista filtrada pela categoria atual, persistência de várias características em JSONB, mantendo campos escalares anteriores para compatibilidade (primeiro valor). Tamanho e PCD são únicos. Catálogo considera múltiplos valores nos filtros; opções anteriores permanecem disponíveis. Registros legados são carregados pelos campos anteriores até serem salvos no novo formato.

## Roteiro de validação manual
- Entre com conta A, adicione duas bonecas, saia e entre com conta B; verifique o carrinho vazio, adicione outro produto e volte à conta A. Confirme que cada carrinho mantém sua seleção. Abra uma aba antiga depois de trocar conta.
- Com uma conta autenticada, prepare checkout de boneca pronta, escolha endereço e frete e confira o total do Brick. Use somente credenciais e cartões de teste. Verifique aprovação, rejeição e pendência; confira o número do pedido, o status e a limpeza do carrinho após criação do pedido. Repita o clique/requisição e confira se não criou um segundo pedido.
- Teste a edição antes de iniciar produção/separação; para pedidos pagos, altere apenas dados ou combinações de itens que conservem o total. Avance a etapa no admin e tente editar pela URL: deve retornar 409. Volte a etapa para zero e confirme que a edição permanece bloqueada.
- Cadastre, filtre, edite e exclua matérias-primas. Tente quantidade negativa e fracionária em unidades; devem ser rejeitadas.
- Cadastre duas cores de cabelo e uma de pele; alterne categorias, remova uma opção, salve, reabra a edição e confira o catálogo.

## Validação realizada
`npm test`: 44 testes aprovados, incluindo testes existentes, isolamento lógico, troca de conta, bloqueio operacional, preservação de características por categoria e compilação de templates. Verificação `node --check` dos JavaScript de rotas, serviços, modelos, utilitários e scripts: sem erros. Não foi executado um servidor PostgreSQL real nem enviado pagamento ao Mercado Pago. A integração pode continuar apresentando HTTP 401 se houver problema de credenciais/conta/permissões; esta revisão não altera chaves, configurações de teste ou webhook. O ZIP não inclui `.env`, `.git`, `node_modules` ou o backup de banco presente na entrada.
