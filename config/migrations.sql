-- Malbi Doll - migracoes consolidadas do banco existente.
-- Pre-requisito: estrutura base (itens, categoria e subcategoria) ja instalada.
-- Execute com um usuario proprietario das tabelas ou com privilegios suficientes.
-- psql: use -v ON_ERROR_STOP=1. As alteracoes sao agrupadas em uma transacao.
-- Operacoes manuais (corpo padrao e promocao de administrador) nao sao executadas.

BEGIN;

ALTER TABLE itens
ADD COLUMN IF NOT EXISTS miniatura TEXT;

ALTER TABLE itens ADD COLUMN IF NOT EXISTS padrao BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS itens_um_padrao_idx
ON itens (padrao) WHERE padrao = TRUE;

UPDATE itens SET padrao = TRUE
WHERE id = (
    SELECT i.id FROM itens i
    JOIN subcategoria s ON s.id = i.subcategoria_id
    JOIN categoria c ON c.id = s.categoria_id
    WHERE c.nome = 'Corpo'
    ORDER BY i.id ASC LIMIT 1
)
AND NOT EXISTS (SELECT 1 FROM itens WHERE padrao = TRUE);

SELECT i.id, i.nome, s.nome AS subcategoria, i.padrao
FROM itens i JOIN subcategoria s ON s.id = i.subcategoria_id
JOIN categoria c ON c.id = s.categoria_id
WHERE c.nome = 'Corpo' ORDER BY i.id;

-- Exemplo manual (nao executado pela migracao): trocar o corpo padrao.
-- Substitua x pelo ID desejado antes de executar separadamente.
-- BEGIN;
-- UPDATE itens SET padrao = FALSE WHERE padrao = TRUE;
-- UPDATE itens SET padrao = TRUE
-- WHERE id = x
-- AND subcategoria_id IN (
--     SELECT s.id FROM subcategoria s JOIN categoria c ON c.id = s.categoria_id
--     WHERE c.nome = 'Corpo'
-- );
-- COMMIT;

ALTER TABLE itens ADD COLUMN IF NOT EXISTS pontos_referencia JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Execute uma vez no banco existente, sem apagar itens.
CREATE TABLE IF NOT EXISTS tamanhos_corpo (
 id SERIAL PRIMARY KEY,
 nome VARCHAR(30) NOT NULL UNIQUE,
 ordem INTEGER NOT NULL DEFAULT 0
);
INSERT INTO tamanhos_corpo(nome,ordem) VALUES ('P',1),('M',2),('G',3)
ON CONFLICT(nome) DO NOTHING;
ALTER TABLE itens ADD COLUMN IF NOT EXISTS tamanho_corpo_id INTEGER REFERENCES tamanhos_corpo(id);
CREATE INDEX IF NOT EXISTS itens_tamanho_corpo_idx ON itens(tamanho_corpo_id);
-- Os corpos antigos permanecem sem tamanho até serem editados.
-- Para criar outros tamanhos futuramente:
-- INSERT INTO tamanhos_corpo(nome, ordem) VALUES ('GG',4);

-- Execute UMA vez no banco existente (não apaga dados).
CREATE TABLE IF NOT EXISTS bonecas_np (
 id SERIAL PRIMARY KEY,
 nome VARCHAR(120) NOT NULL,
 descricao TEXT NOT NULL DEFAULT '',
 preco NUMERIC(10,2) NOT NULL CHECK (preco >= 0),
 imagem BYTEA,
 ativo BOOLEAN NOT NULL DEFAULT TRUE,
 criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS avaliacoes_np (
 id SERIAL PRIMARY KEY,
 boneca_id INTEGER NOT NULL REFERENCES bonecas_np(id) ON DELETE CASCADE,
 nome VARCHAR(80) NOT NULL,
 estrelas SMALLINT NOT NULL CHECK (estrelas BETWEEN 0 AND 5),
 comentario VARCHAR(2000) NOT NULL,
 foto BYTEA,
 criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS avaliacoes_np_boneca_idx ON avaliacoes_np (boneca_id, criado_em DESC);

-- Executar uma vez no PostgreSQL. Não exclui avaliações anteriores.
CREATE TABLE IF NOT EXISTS usuarios (
 id SERIAL PRIMARY KEY, nome VARCHAR(100) NOT NULL, email VARCHAR(255) NOT NULL UNIQUE,
 senha_hash TEXT NOT NULL, tipo VARCHAR(20) NOT NULL DEFAULT 'cliente' CHECK (tipo IN ('cliente','admin')),
 foto BYTEA, foto_tipo VARCHAR(30), criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS recuperacoes_senha (
 id BIGSERIAL PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 token_hash CHAR(64) NOT NULL UNIQUE, expira_em TIMESTAMPTZ NOT NULL, usado_em TIMESTAMPTZ
);
ALTER TABLE avaliacoes_np ADD COLUMN IF NOT EXISTS usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS avaliacoes_usuario_idx ON avaliacoes_np(usuario_id);
-- Avaliações antigas continuam com nome e foto originais; novas são vinculadas à conta.

CREATE TABLE IF NOT EXISTS "session" (
    "sid" VARCHAR NOT NULL PRIMARY KEY,
    "sess" JSON NOT NULL,
    "expire" TIMESTAMP(6) NOT NULL
);

CREATE INDEX IF NOT EXISTS "IDX_session_expire"
ON "session" ("expire");

-- Execute uma vez no banco MalbiDoll, sem apagar dados existentes.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS apelido VARCHAR(40);
CREATE TABLE IF NOT EXISTS usuario_enderecos (
 id SERIAL PRIMARY KEY,
 usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 apelido VARCHAR(50),
 cep VARCHAR(9) NOT NULL,
 logradouro VARCHAR(150) NOT NULL,
 numero VARCHAR(20) NOT NULL,
 complemento VARCHAR(100),
 bairro VARCHAR(100) NOT NULL,
 cidade VARCHAR(100) NOT NULL,
 estado CHAR(2) NOT NULL,
 principal BOOLEAN NOT NULL DEFAULT FALSE,
 criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_usuario_enderecos_usuario ON usuario_enderecos(usuario_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_endereco_principal_unico ON usuario_enderecos(usuario_id) WHERE principal;
-- Se o usuário da aplicação não for dono das tabelas, conceda SELECT/INSERT/UPDATE/DELETE
-- em usuario_enderecos e SELECT/UPDATE em usuarios, além de USAGE na sequência.

ALTER TABLE itens ADD COLUMN IF NOT EXISTS cores JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Execute uma vez no PostgreSQL, preservando os dados atuais.
CREATE TABLE IF NOT EXISTS favoritos_np (
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    boneca_id INTEGER NOT NULL REFERENCES bonecas_np(id) ON DELETE CASCADE,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (usuario_id, boneca_id)
);
CREATE INDEX IF NOT EXISTS favoritos_np_boneca_idx ON favoritos_np(boneca_id);
ALTER TABLE avaliacoes_np
    ADD COLUMN IF NOT EXISTS usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS avaliacoes_usuario_idx ON avaliacoes_np(usuario_id);
-- Promova uma conta existente manualmente, substituindo o e-mail:
-- UPDATE usuarios SET tipo = 'admin' WHERE email = 'email-do-administrador@exemplo.com';

-- Promocao de administrador deve ser feita manualmente, quando autorizada.

-- Pedidos persistentes e itens congelados no momento da compra.
CREATE TABLE IF NOT EXISTS pedidos (
    id BIGSERIAL PRIMARY KEY,
    numero TEXT NOT NULL UNIQUE,
    usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    cliente_nome TEXT NOT NULL,
    cliente_email TEXT NOT NULL,
    tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('np', 'personalizada')),
    itens JSONB NOT NULL,
    endereco JSONB NOT NULL,
    frete TEXT NOT NULL,
    valor_frete NUMERIC(10,2) NOT NULL,
    total NUMERIC(10,2) NOT NULL,
    pagamento_metodo TEXT NOT NULL,
    pagamento_status TEXT NOT NULL DEFAULT 'aguardando',
    producao_status TEXT NOT NULL DEFAULT 'aguardando',
    mercado_pago_preferencia_id TEXT,
    mercado_pago_pagamento_id TEXT UNIQUE,
    pago_em TIMESTAMPTZ,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pedidos_tipo_data_idx ON pedidos(tipo, criado_em ASC, id ASC);
CREATE INDEX IF NOT EXISTS pedidos_usuario_idx ON pedidos(usuario_id);

-- Progresso sequencial e datas de envio e entrega.

ALTER TABLE pedidos
ADD COLUMN IF NOT EXISTS etapa_producao INTEGER NOT NULL DEFAULT 0;

ALTER TABLE pedidos
ADD COLUMN IF NOT EXISTS enviado_em TIMESTAMPTZ;

ALTER TABLE pedidos
ADD COLUMN IF NOT EXISTS entregue_em TIMESTAMPTZ;

-- Atualiza os pedidos já existentes.

UPDATE pedidos
SET etapa_producao = CASE
    WHEN producao_status = 'aguardando' THEN 0
    WHEN producao_status = 'em_producao' THEN 1
    WHEN producao_status = 'pronto' THEN
        CASE
            WHEN tipo = 'np' THEN 3
            ELSE 4
        END
    WHEN producao_status IN ('enviado', 'entregue') THEN
        CASE
            WHEN tipo = 'np' THEN 4
            ELSE 5
        END
    ELSE etapa_producao
END
WHERE etapa_producao = 0
  AND producao_status <> 'aguardando';

ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS entrega_confirmada_por TEXT;

CREATE TABLE IF NOT EXISTS pagamento_historico (
    id BIGSERIAL PRIMARY KEY,
    pedido_id BIGINT NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    status_anterior TEXT NOT NULL,
    status_novo TEXT NOT NULL,
    valor NUMERIC(10,2) NOT NULL,
    administrador_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
    observacao VARCHAR(200) NOT NULL DEFAULT '',
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS pagamento_historico_pedido_idx ON pagamento_historico(pedido_id, criado_em DESC);

CREATE TABLE IF NOT EXISTS solicitacoes_reembolso (
 id BIGSERIAL PRIMARY KEY, pedido_id BIGINT NOT NULL UNIQUE REFERENCES pedidos(id) ON DELETE CASCADE,
 usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 motivo VARCHAR(60) NOT NULL, detalhes VARCHAR(50) NOT NULL DEFAULT '',
 status VARCHAR(20) NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','recusado')),
 criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(), analisado_em TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS solicitacoes_reembolso_status_idx ON solicitacoes_reembolso(status, criado_em DESC);

-- Moderação de contas e denúncias de avaliações.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS bloqueado_em TIMESTAMPTZ;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS bloqueio_motivo VARCHAR(100);
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS bloqueio_detalhes VARCHAR(200);
CREATE TABLE IF NOT EXISTS denuncias_avaliacoes (
 id BIGSERIAL PRIMARY KEY,
 avaliacao_id INTEGER NOT NULL REFERENCES avaliacoes_np(id) ON DELETE CASCADE,
 denunciante_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 denunciado_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 motivo VARCHAR(40) NOT NULL CHECK(motivo IN ('spam','ofensa','assedio','discriminacao','improprio','outro')),
 detalhes VARCHAR(50) NOT NULL DEFAULT '',
 status VARCHAR(20) NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente','arquivada','removida')),
 criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(), analisado_em TIMESTAMPTZ,
 administrador_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
 UNIQUE(avaliacao_id, denunciante_id)
);
CREATE INDEX IF NOT EXISTS denuncias_denunciado_idx ON denuncias_avaliacoes(denunciado_id);
CREATE INDEX IF NOT EXISTS denuncias_denunciante_idx ON denuncias_avaliacoes(denunciante_id);

ALTER TABLE avaliacoes_np ADD COLUMN IF NOT EXISTS resposta_admin VARCHAR(2000);
ALTER TABLE avaliacoes_np ADD COLUMN IF NOT EXISTS resposta_em TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS atendimentos (
 id BIGSERIAL PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 assunto VARCHAR(100) NOT NULL, pedido_id BIGINT NULL REFERENCES pedidos(id) ON DELETE SET NULL,
 status VARCHAR(24) NOT NULL DEFAULT 'aberto' CHECK(status IN ('aberto','em_andamento','aguardando_cliente','resolvido')),
 criado_em TIMESTAMPTZ NOT NULL DEFAULT now(), atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS atendimento_mensagens (
 id BIGSERIAL PRIMARY KEY, atendimento_id BIGINT NOT NULL REFERENCES atendimentos(id) ON DELETE CASCADE,
 autor_id INTEGER NOT NULL REFERENCES usuarios(id), mensagem VARCHAR(3000) NOT NULL,
 lida_em TIMESTAMPTZ, criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_atendimento_usuario ON atendimentos(usuario_id, atualizado_em DESC);
CREATE INDEX IF NOT EXISTS idx_atendimento_mensagens ON atendimento_mensagens(atendimento_id, id);

-- Atividades administrativas para o resumo de auditoria no Dashboard.
CREATE TABLE IF NOT EXISTS auditoria_admin (
  id BIGSERIAL PRIMARY KEY,
  administrador_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  acao VARCHAR(50) NOT NULL,
  entidade VARCHAR(30) NOT NULL,
  entidade_id BIGINT,
  descricao VARCHAR(250) NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS auditoria_admin_data_idx
  ON auditoria_admin (criado_em DESC, id DESC);

CREATE TABLE IF NOT EXISTS atendimento_excecoes (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  sem_limites BOOLEAN NOT NULL DEFAULT FALSE,
  bloqueado_ate TIMESTAMPTZ
);

-- Conversas vinculadas a solicitações de reembolso e anexos privados.
ALTER TABLE atendimentos ADD COLUMN IF NOT EXISTS tipo VARCHAR(20) NOT NULL DEFAULT 'geral';
ALTER TABLE atendimentos ADD COLUMN IF NOT EXISTS reembolso_id BIGINT UNIQUE REFERENCES solicitacoes_reembolso(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS atendimento_anexos (
  id BIGSERIAL PRIMARY KEY,
  mensagem_id BIGINT NOT NULL REFERENCES atendimento_mensagens(id) ON DELETE CASCADE,
  nome_arquivo TEXT NOT NULL,
  nome_original VARCHAR(180) NOT NULL,
  mime VARCHAR(20) NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_atendimento_anexos_mensagem ON atendimento_anexos(mensagem_id);

ALTER TABLE atendimento_mensagens ALTER COLUMN autor_id DROP NOT NULL;
ALTER TABLE solicitacoes_reembolso ALTER COLUMN detalhes TYPE VARCHAR(3000);


ALTER TABLE atendimentos ADD COLUMN IF NOT EXISTS oculto_cliente BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE atendimento_anexos ADD COLUMN IF NOT EXISTS conteudo BYTEA;
-- A restricao de status de reembolso e atualizada no bloco financeiro ao final.


-- Características do catálogo de bonecas prontas
ALTER TABLE bonecas_np
  ADD COLUMN IF NOT EXISTS cor_pele VARCHAR(80),
  ADD COLUMN IF NOT EXISTS cor_cabelo VARCHAR(80),
  ADD COLUMN IF NOT EXISTS cor_olhos VARCHAR(80),
  ADD COLUMN IF NOT EXISTS tamanho NUMERIC(6,2) CHECK (tamanho > 0),
  ADD COLUMN IF NOT EXISTS genero VARCHAR(80),
  ADD COLUMN IF NOT EXISTS tipo VARCHAR(80),
  ADD COLUMN IF NOT EXISTS pcd BOOLEAN,
  ADD COLUMN IF NOT EXISTS estoque INTEGER CHECK (estoque >= 0);

CREATE TABLE IF NOT EXISTS boneca_caracteristicas (
 campo text NOT NULL CHECK (campo IN ('cor_pele','cor_cabelo','cor_olhos','genero','tipo','tamanho')),
 chave text NOT NULL,
 valor text NOT NULL,
 PRIMARY KEY (campo,chave)
);
CREATE OR REPLACE FUNCTION normalizar_caracteristica_boneca(v text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT translate(lower(btrim(regexp_replace(v, '[[:space:]]+', ' ', 'g'))), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn');
$$;
CREATE OR REPLACE FUNCTION reutilizar_caracteristica_boneca(c text, v text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE k text; resultado text;
BEGIN
 IF v IS NULL OR btrim(v) = '' THEN RETURN NULL; END IF;
 v := btrim(regexp_replace(v, '[[:space:]]+', ' ', 'g'));
 k := normalizar_caracteristica_boneca(v);
 INSERT INTO boneca_caracteristicas(campo,chave,valor) VALUES(c,k,v)
 ON CONFLICT(campo,chave) DO UPDATE SET valor = boneca_caracteristicas.valor
 RETURNING valor INTO resultado;
 RETURN resultado;
END;
$$;
CREATE OR REPLACE FUNCTION padronizar_boneca_np() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.cor_pele := reutilizar_caracteristica_boneca('cor_pele',NEW.cor_pele);
 NEW.cor_cabelo := reutilizar_caracteristica_boneca('cor_cabelo',NEW.cor_cabelo);
 NEW.cor_olhos := reutilizar_caracteristica_boneca('cor_olhos',NEW.cor_olhos);
 NEW.genero := reutilizar_caracteristica_boneca('genero',NEW.genero);
 NEW.tipo := reutilizar_caracteristica_boneca('tipo',NEW.tipo);
 PERFORM reutilizar_caracteristica_boneca('tamanho',NEW.tamanho::text);
 RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS padronizar_boneca_np ON bonecas_np;
CREATE TRIGGER padronizar_boneca_np BEFORE INSERT OR UPDATE OF cor_pele,cor_cabelo,cor_olhos,genero,tipo,tamanho ON bonecas_np FOR EACH ROW EXECUTE FUNCTION padronizar_boneca_np();
DO $$ DECLARE b record; BEGIN
 FOR b IN SELECT id FROM bonecas_np ORDER BY id LOOP
 UPDATE bonecas_np SET cor_pele=cor_pele WHERE id=b.id;
 END LOOP;
END $$;
-- Estrutura financeira histórica: preservada para compatibilidade com registros anteriores.
-- Novos pedidos usam pagamento_ambiente=simulado; nenhuma integração externa é executada.
-- Requer as tabelas das migracoes anteriores: pedidos, usuarios, bonecas_np,
-- solicitacoes_reembolso e pagamento_historico. Nao recria nem apaga dados.
ALTER TABLE bonecas_np ADD COLUMN IF NOT EXISTS estoque INTEGER CHECK (estoque >= 0);
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS mercado_pago_pagamento_id TEXT UNIQUE;
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS pago_em TIMESTAMPTZ;
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS pagamento_ambiente TEXT NOT NULL DEFAULT 'legado';
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS checkout_chave UUID UNIQUE;
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS estoque_reservado BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS pagamentos (
 id UUID PRIMARY KEY, pedido_id BIGINT NOT NULL REFERENCES pedidos(id) ON DELETE RESTRICT,
 ambiente TEXT NOT NULL CHECK (ambiente IN ('teste','producao')),
 gateway_id TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'criando', status_gateway TEXT,
 metodo TEXT, valor NUMERIC(10,2) NOT NULL CHECK (valor > 0), taxa NUMERIC(10,2), valor_liquido NUMERIC(10,2),
 criado_em TIMESTAMPTZ NOT NULL DEFAULT now(), atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(), aprovado_em TIMESTAMPTZ,
 gateway_atualizado_em TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS pagamentos_pedido_idx ON pagamentos(pedido_id, criado_em DESC);
CREATE UNIQUE INDEX IF NOT EXISTS pagamentos_ativos_idx ON pagamentos(pedido_id) WHERE status NOT IN ('recusado','cancelado','expirado');
CREATE TABLE IF NOT EXISTS reembolsos_financeiros (
 id UUID PRIMARY KEY, solicitacao_id BIGINT NOT NULL UNIQUE REFERENCES solicitacoes_reembolso(id) ON DELETE RESTRICT,
 pagamento_id UUID NOT NULL REFERENCES pagamentos(id) ON DELETE RESTRICT,
 administrador_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
 gateway_id TEXT UNIQUE, valor NUMERIC(10,2) NOT NULL CHECK (valor > 0),
 status TEXT NOT NULL DEFAULT 'processando', criado_em TIMESTAMPTZ NOT NULL DEFAULT now(), concluido_em TIMESTAMPTZ
);
ALTER TABLE pagamento_historico ADD COLUMN IF NOT EXISTS pagamento_id UUID REFERENCES pagamentos(id) ON DELETE RESTRICT;
ALTER TABLE solicitacoes_reembolso DROP CONSTRAINT IF EXISTS solicitacoes_reembolso_status_check;
ALTER TABLE solicitacoes_reembolso ADD CONSTRAINT solicitacoes_reembolso_status_check CHECK (status IN ('pendente','aprovado','recusado','cancelado','processando','falha','concluido'));

-- Controle de estoque: a coluna estoque continua sendo o saldo livre.
-- A migração recupera reservas anteriores, sem descontar vendas novamente.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='bonecas_np' AND column_name='estoque_reservado') THEN
    ALTER TABLE bonecas_np ADD COLUMN estoque_reservado INTEGER NOT NULL DEFAULT 0 CHECK (estoque_reservado >= 0);
    UPDATE bonecas_np b SET estoque_reservado = r.qtd
    FROM (SELECT (i->>'id')::int AS id, SUM((i->>'quantidade')::int)::int AS qtd
          FROM pedidos p CROSS JOIN LATERAL jsonb_array_elements(p.itens) i
          WHERE p.tipo='np' AND p.estoque_reservado GROUP BY 1) r WHERE b.id=r.id;
  END IF;
END $$;
UPDATE bonecas_np SET estoque=0 WHERE estoque IS NULL;
ALTER TABLE bonecas_np ALTER COLUMN estoque SET DEFAULT 0;
ALTER TABLE bonecas_np ALTER COLUMN estoque SET NOT NULL;
ALTER TABLE bonecas_np ADD COLUMN IF NOT EXISTS estoque_minimo INTEGER NOT NULL DEFAULT 3 CHECK (estoque_minimo >= 0);
ALTER TABLE bonecas_np ADD COLUMN IF NOT EXISTS estoque_fisico BIGINT GENERATED ALWAYS AS (estoque::bigint + estoque_reservado::bigint) STORED;
CREATE TABLE IF NOT EXISTS movimentacoes_estoque (
  id BIGSERIAL PRIMARY KEY, boneca_id INTEGER REFERENCES bonecas_np(id) ON DELETE SET NULL,
  produto TEXT NOT NULL, tipo TEXT NOT NULL, saldo INTEGER NOT NULL, reservado INTEGER NOT NULL,
  variacao_livre BIGINT NOT NULL, variacao_fisica BIGINT NOT NULL,
  pedido_id BIGINT REFERENCES pedidos(id) ON DELETE SET NULL, criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION registrar_movimentacao_estoque() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE anterior INTEGER := 0; reserva_anterior INTEGER := 0; movimento TEXT;
BEGIN
  IF TG_OP='UPDATE' THEN anterior:=OLD.estoque; reserva_anterior:=OLD.estoque_reservado; END IF;
  IF TG_OP='UPDATE' AND anterior=NEW.estoque AND reserva_anterior=NEW.estoque_reservado THEN RETURN NEW; END IF;
  movimento := COALESCE(NULLIF(current_setting('malbidoll.movimento_estoque',true),''), CASE WHEN TG_OP='INSERT' THEN 'cadastro' ELSE 'ajuste' END);
  INSERT INTO movimentacoes_estoque(boneca_id,produto,tipo,saldo,reservado,variacao_livre,variacao_fisica,pedido_id)
    VALUES(NEW.id,NEW.nome,movimento,NEW.estoque,NEW.estoque_reservado,NEW.estoque::bigint-anterior,
      NEW.estoque::bigint+NEW.estoque_reservado-anterior-reserva_anterior,NULLIF(current_setting('malbidoll.pedido_estoque',true),'')::bigint);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_movimentacao_estoque ON bonecas_np;
CREATE TRIGGER trg_movimentacao_estoque AFTER INSERT OR UPDATE OF estoque, estoque_reservado ON bonecas_np FOR EACH ROW EXECUTE FUNCTION registrar_movimentacao_estoque();
-- Características livres de bonecas prontas, sem alterar os filtros tipados.
ALTER TABLE bonecas_np ADD COLUMN IF NOT EXISTS caracteristicas_extras TEXT[] NOT NULL DEFAULT '{}';
COMMIT;

-- Revisão geral: carrinho por conta, matérias-primas e bloqueio operacional permanente.
BEGIN;
CREATE TABLE IF NOT EXISTS carrinho_itens (
 usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 boneca_id INTEGER NOT NULL REFERENCES bonecas_np(id) ON DELETE CASCADE,
 quantidade INTEGER NOT NULL CHECK (quantidade BETWEEN 1 AND 99),
 PRIMARY KEY(usuario_id,boneca_id)
);
CREATE TABLE IF NOT EXISTS materias_primas (
 id SERIAL PRIMARY KEY, nome VARCHAR(120) NOT NULL, categoria VARCHAR(80) NOT NULL,
 unidade VARCHAR(12) NOT NULL CHECK(unidade IN ('un','g','kg','m','cm','ml','l')),
 quantidade NUMERIC(14,3) NOT NULL CHECK(quantidade>=0),
 estoque_minimo NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK(estoque_minimo>=0),
 observacoes VARCHAR(500) NOT NULL DEFAULT '', versao INTEGER NOT NULL DEFAULT 0,
 criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(unidade<>'un' OR (quantidade=trunc(quantidade) AND estoque_minimo=trunc(estoque_minimo)))
);
CREATE UNIQUE INDEX IF NOT EXISTS materias_primas_nome_categoria_idx ON materias_primas(lower(nome),lower(categoria));
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS edicao_bloqueada BOOLEAN NOT NULL DEFAULT false;
UPDATE pedidos SET edicao_bloqueada=true WHERE etapa_producao>0 OR producao_status<>'aguardando';
COMMIT;
BEGIN;
ALTER TABLE bonecas_np ADD COLUMN IF NOT EXISTS caracteristicas_categorizadas JSONB;
COMMIT;
BEGIN;
CREATE OR REPLACE FUNCTION bloquear_edicao_pedido() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   NEW.edicao_bloqueada := OLD.edicao_bloqueada OR NEW.edicao_bloqueada;
 END IF;
 IF NEW.etapa_producao>0 OR NEW.producao_status<>'aguardando' THEN NEW.edicao_bloqueada := true; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_bloquear_edicao_pedido ON pedidos;
CREATE TRIGGER trg_bloquear_edicao_pedido BEFORE INSERT OR UPDATE OF etapa_producao,producao_status,edicao_bloqueada ON pedidos FOR EACH ROW EXECUTE FUNCTION bloquear_edicao_pedido();
CREATE OR REPLACE FUNCTION padronizar_caracteristicas_categorizadas() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE grupo record; entrada text; resultado jsonb; valores jsonb; padrao text;
BEGIN
 IF NEW.caracteristicas_categorizadas IS NULL THEN RETURN NEW; END IF;
 resultado := '{}'::jsonb;
 FOR grupo IN SELECT * FROM jsonb_each(NEW.caracteristicas_categorizadas) LOOP
  valores := '[]'::jsonb;
  FOR entrada IN SELECT jsonb_array_elements_text(grupo.value) LOOP
   padrao := entrada;
   IF grupo.key IN ('cor_pele','cor_cabelo','cor_olhos','genero','tipo','tamanho') THEN
    padrao := reutilizar_caracteristica_boneca(grupo.key,entrada);
   END IF;
   IF NOT valores @> jsonb_build_array(padrao) THEN valores := valores || jsonb_build_array(padrao); END IF;
  END LOOP;
  resultado := resultado || jsonb_build_object(grupo.key,valores);
 END LOOP;
 NEW.caracteristicas_categorizadas := resultado;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_padronizar_caracteristicas_categorizadas ON bonecas_np;
CREATE TRIGGER trg_padronizar_caracteristicas_categorizadas BEFORE INSERT OR UPDATE OF caracteristicas_categorizadas ON bonecas_np FOR EACH ROW EXECUTE FUNCTION padronizar_caracteristicas_categorizadas();
COMMIT;
-- Permissões das novas estruturas para o papel padrão da aplicação, quando existente.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='malbidoll') THEN
  GRANT SELECT, INSERT, UPDATE, DELETE ON carrinho_itens, materias_primas TO malbidoll;
  GRANT USAGE, SELECT ON SEQUENCE materias_primas_id_seq TO malbidoll;
 END IF;
END $$;

-- CRUD de opções de características de bonecas prontas (inclui opções extras).
BEGIN;
ALTER TABLE boneca_caracteristicas DROP CONSTRAINT IF EXISTS boneca_caracteristicas_campo_check;
ALTER TABLE boneca_caracteristicas ADD CONSTRAINT boneca_caracteristicas_campo_check CHECK (campo IN ('cor_pele','cor_cabelo','cor_olhos','genero','tipo','tamanho','extra'));
-- Preserva opções de bonecas já cadastradas, inclusive depois de desmarcadas.
DO $$ DECLARE opcao record; BEGIN
 FOR opcao IN
  SELECT 'extra'::text AS campo, unnest(caracteristicas_extras) AS valor FROM bonecas_np
  UNION SELECT j.key,v.valor FROM bonecas_np b CROSS JOIN LATERAL jsonb_each(COALESCE(b.caracteristicas_categorizadas,'{}'::jsonb)) j CROSS JOIN LATERAL jsonb_array_elements_text(j.value) v(valor)
 LOOP
  IF opcao.campo IN ('cor_pele','cor_cabelo','cor_olhos','genero','tipo','tamanho','extra') THEN
   PERFORM reutilizar_caracteristica_boneca(opcao.campo,opcao.valor);
  END IF;
 END LOOP;
END $$;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='malbidoll') THEN
  GRANT SELECT, INSERT, UPDATE, DELETE ON boneca_caracteristicas TO malbidoll;
 END IF;
END $$;
COMMIT;

-- Fluxos independentes de preparação e envio único (inclui pedidos mistos).
BEGIN;
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS etapas_itens JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE pedidos DROP CONSTRAINT IF EXISTS pedidos_tipo_check;
ALTER TABLE pedidos ADD CONSTRAINT pedidos_tipo_check CHECK (tipo IN ('np','personalizada','misto'));
-- Uma embalagem concluída no sistema anterior não comprova a emissão de nota fiscal.
UPDATE pedidos SET producao_status = CASE WHEN tipo='np' THEN 'em_separacao' ELSE 'em_producao' END,
  etapa_producao = CASE WHEN tipo='np' THEN 1 ELSE 2 END
WHERE producao_status IN ('separado','conferido','embalado','pronto','producao_finalizada')
   OR (tipo='personalizada' AND producao_status='em_producao' AND etapa_producao=1 AND etapas_itens='{}'::jsonb);
-- Imagens NP copiadas na compra, sem vínculo com a exclusão do produto original.
CREATE TABLE IF NOT EXISTS pedido_imagens_np (
  pedido_id BIGINT NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  boneca_id INTEGER NOT NULL,
  imagem BYTEA NOT NULL,
  PRIMARY KEY(pedido_id,boneca_id)
);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='malbidoll') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON pedido_imagens_np TO malbidoll;
  END IF;
END $$;
COMMIT;

-- Carrinho: configurações independentes de bonecas e peças avulsas.
BEGIN;
CREATE TABLE IF NOT EXISTS carrinho_personalizacoes (
 id SERIAL PRIMARY KEY,
 usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 modo TEXT NOT NULL CHECK (modo IN ('boneca','item')),
 configuracao JSONB NOT NULL CHECK (jsonb_typeof(configuracao)='object'),
 quantidade INTEGER NOT NULL DEFAULT 1 CHECK (quantidade BETWEEN 1 AND 99)
);
CREATE INDEX IF NOT EXISTS carrinho_personalizacoes_usuario_idx ON carrinho_personalizacoes(usuario_id);
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='malbidoll') THEN
  GRANT SELECT, INSERT, UPDATE, DELETE ON carrinho_personalizacoes TO malbidoll;
  GRANT USAGE, SELECT ON SEQUENCE carrinho_personalizacoes_id_seq TO malbidoll;
 END IF;
END $$;
COMMIT;
