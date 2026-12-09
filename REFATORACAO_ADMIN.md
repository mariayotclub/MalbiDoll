# Refatoração administrativa

## Atualização local
- Preserve o `.env`, o banco PostgreSQL e os backups locais. O ZIP não inclui `.env`, `.git`, `node_modules` nem o dump antigo.
- Antes de iniciar, execute a migração consolidada `config/migrations.sql` no banco existente, com um usuário proprietário das tabelas. A nova coluna `bonecas_np.caracteristicas_extras` é `TEXT[] NOT NULL DEFAULT '{}'`; a migração é idempotente. Os campos de características tipadas continuam existentes.
- Execute `npm ci` (se necessário), `npm test` e `npm start`.

## Mudanças
- `components/dashboardMenu.ejs`: somente rotas funcionais, incluindo o editor visual.
- `public/styles/adminUI.css`, `public/scripts/adminUI.js`: estilos, filtros locais e comportamento de modais compartilhados. Os filtros existentes de servidor foram preservados. A busca local atua nos registros carregados; o histórico de estoque continua limitado à consulta original.
- `components/modalAdmin.ejs` reutiliza as classes de confirmação do projeto; formulários de bonecas, avaliações e bloqueio de clientes usam esse componente. Os modais de edição SVG mantêm a estrutura especializada e identificadores para preservar os editores, com estilos e acessibilidade compartilhados.
- `views/admin/bonecas.ejs`, `components/formBonecaAdmin.ejs`, `components/caracteristicasBoneca.ejs`: tabela e modais de cadastro/edição; características com tags. Os tipos existentes aceitam um valor; extras aceitam múltiplos valores (até 30). A edição sem imagem mantém a imagem anterior. Estoque permanece gerenciado pelo painel próprio.
- `routes/lojaRoutes.js`, `models/lojaModel.js`: validação e persistência da lista de características. As características extras existentes são sugeridas para reutilização.
- Itens e atendimento usam tabelas para suas listagens principais; editor visual e conversa mantêm seus layouts especializados.

## Verificação
38 testes automatizados aprovados (36 existentes + 2 novos); templates EJS compilados. Não foram executados testes de integração com o banco real, testes visuais em navegador ou auditoria de todos os estados CSS. As folhas especializadas foram mantidas quando necessárias para os fluxos existentes.

## Segunda revisão: visibilidade e atendimento
- `bonecas_np.ativo` já existe e foi reutilizado. Não há migração nova nesta revisão. Se já executou a migração de `caracteristicas_extras` da revisão anterior, não precisa alterar o banco.
- A rota `POST /admin/bonecas/:id/visibilidade` exige administrador autenticado e CSRF válido. Atualiza exclusivamente `ativo`, registra auditoria e responde JSON para atualizar a tabela, o filtro e o checkbox de edição; sem JavaScript, o formulário redireciona ao painel. Ocultar mantém o registro, estoque, avaliações e pedidos existentes. Home, catálogo, favoritos, detalhes, API de inclusão no carrinho e validação do checkout já filtram produtos ativos. A URL pública da imagem permanece acessível para não quebrar miniaturas administrativas e referências de pedidos anteriores. A mudança não é um controle de confidencialidade de imagens.
- Atendimento: três painéis com rolagem interna em telas largas, dois em larguras intermediárias e um em celulares, com menu administrativo inicialmente recolhido em telas pequenas. Balões do administrador e bot usam `#443653` / `#f5f1fc` no tema escuro, preservando a geometria, a estrutura, as quebras e os horários. Botões principais usam `--superficie-noturna` (`#1c1924`).
- Confirmação do envio de pedidos agora reutiliza `window.confirmarAcao`, eliminando o modal exclusivo duplicado. Estados ativos recebem `aria-current` correto.
- Validação: testes automatizados com banco simulado (40 aprovados), compilação de templates e Chromium com HTML EJS renderizado com dados fictícios, em 1440, 1100 e 390 px. Verificados contraste, alinhamento, quebra de linhas, rolagem do chat, ausência de overflow horizontal e abertura/fechamento do modal de edição. Não foi usado o PostgreSQL real nem o Mercado Pago real, nem foram auditados visualmente todos os estados de todas as páginas. Os modais especializados SVG continuam sendo os componentes existentes, com estrutura própria para não quebrar seus scripts; não são literalmente idênticos aos modais de confirmação.
