import multer from 'multer';
import { Router } from 'express';
import pool from '../config/database.js';
import { exigirLogin, exigirAdmin } from '../middlewares/acesso.js';
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 5, fields: 3 } });
const motivosFoto = ['Produto com defeito', 'Produto danificado no transporte', 'Produto diferente do solicitado', 'Insatisfação com o produto'];
function receberFotos(req, res, next) {
  upload.array('fotos', 5)(req, res, error => {
    if (error) return res.status(400).json({ erro: 'Envie até 5 imagens de 5 MB.' });
    for (const foto of req.files || []) {
      const b = foto.buffer;
      const mime = b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png'
        : b[0] === 255 && b[1] === 216 && b[2] === 255 ? 'image/jpeg'
        : b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : null;
      if (!mime) return res.status(400).json({ erro: 'Formato de imagem inválido.' });
      foto.mimetype = mime;
    }
    next();
  });
}
const id = v => /^\d+$/.test(String(v)) && Number(v) > 0 ? String(v) : null;
const erro = (res, e) => { console.error('Atendimento:', e); res.status(500).json({ erro: 'Não foi possível concluir a operação.' }); };
const guard = async (req, res, next) => { try { const a = await pool.query('SELECT * FROM atendimentos WHERE id=$1 AND (($2::boolean AND (status=\'resolvido\' OR etapa=\'humano\')) OR (usuario_id=$3 AND NOT oculto_cliente))', [id(req.params.id) || 0, req.usuario.tipo === 'admin', req.usuario.id]); if (!a.rowCount) return res.sendStatus(404); req.atendimento = a.rows[0]; next(); } catch (e) { erro(res, e) } };
router.get('/api/atendimentos', exigirLogin, async (req, res) => { try { const r = await pool.query(`SELECT a.*,r.status AS reembolso_status,p.numero AS pedido_numero, (SELECT COUNT(*)::int FROM atendimento_mensagens m WHERE m.atendimento_id=a.id AND m.autor_id IS DISTINCT FROM $1 AND m.lida_em IS NULL) AS nao_lidas FROM atendimentos a LEFT JOIN pedidos p ON p.id=a.pedido_id LEFT JOIN solicitacoes_reembolso r ON r.id=a.reembolso_id WHERE a.usuario_id=$1 AND NOT a.oculto_cliente ORDER BY a.atualizado_em DESC LIMIT 100`, [req.usuario.id]); res.json(r.rows) } catch (e) { erro(res, e) } });
// Os limites são aplicados em transação com bloqueio por usuário para evitar concorrência.
const LIMITE_DIARIO = 3;

const LIMITE_MENSAGENS = 5;

router.post('/api/atendimentos', exigirLogin, async (req, res) => {
  const assunto = String(req.body.assunto || '').trim().slice(0, 100);
  if (!assunto) return res.status(400).json({ erro: 'Informe o assunto.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE', [req.usuario.id]);
    const existente = await client.query("SELECT * FROM atendimentos WHERE usuario_id=$1 AND status<>'resolvido' AND NOT oculto_cliente LIMIT 1", [req.usuario.id]);
    if (existente.rowCount) {
      await client.query('COMMIT');
      return res.json(existente.rows[0]);
    }
    const excecao = await client.query(
      'SELECT sem_limites, bloqueado_ate FROM atendimento_excecoes WHERE usuario_id=$1',
      [req.usuario.id]
    );
    const config = excecao.rows[0] || {};
    if (config.bloqueado_ate && new Date(config.bloqueado_ate) > new Date()) {
      await client.query('ROLLBACK');
      return res.status(429).json({ erro: 'A abertura de atendimentos está temporariamente restrita.' });
    }
    if (!config.sem_limites) {
      const limites = await client.query(`
        SELECT
          COUNT(*) FILTER (WHERE criado_em >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')::int AS hoje,
          COUNT(*) FILTER (WHERE status <> 'resolvido')::int AS ativos
        FROM atendimentos WHERE usuario_id=$1
      `, [req.usuario.id]);
      if (limites.rows[0].hoje >= LIMITE_DIARIO) {
        await client.query('ROLLBACK');
        return res.status(429).json({ erro: 'Limite de 3 novos atendimentos por dia atingido.' });
      }
    }
    let pedido = null;
    if (req.body.pedido_id) {
      const result = await client.query('SELECT id FROM pedidos WHERE id=$1 AND usuario_id=$2',
        [id(req.body.pedido_id) || 0, req.usuario.id]);
      if (!result.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ erro: 'Pedido inválido.' });
      }
      pedido = result.rows[0].id;
    }
    const criado = await client.query(
      "INSERT INTO atendimentos(usuario_id,assunto,pedido_id,etapa) VALUES($1,$2,$3,'triagem') RETURNING *",
      [req.usuario.id, assunto, pedido]
    );
    await client.query('INSERT INTO atendimento_mensagens (atendimento_id,autor_id,mensagem) VALUES ($1,NULL,$2)', [criado.rows[0].id, 'Olá! 💚 Como podemos ajudar?']);
    await client.query('COMMIT');
    res.status(201).json(criado.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    erro(res, error);
  } finally {
    client.release();
  }
});

router.get('/api/atendimentos/pedidos', exigirLogin, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, numero, criado_em FROM pedidos WHERE usuario_id=$1 ORDER BY criado_em DESC, id DESC',
      [req.usuario.id]
    );
    res.json(result.rows);
  } catch (error) { erro(res, error); }
});

router.post('/api/atendimentos/:id/pedido', exigirLogin, guard, async (req, res) => {
  try {
    if (req.usuario.tipo === 'admin' || req.atendimento.tipo === 'reembolso' || req.atendimento.status === 'resolvido') return res.sendStatus(403);
    let pedidoId = null;
    if (req.body.pedido_id) {
      const result = await pool.query(
        'SELECT id FROM pedidos WHERE id=$1 AND usuario_id=$2',
        [id(req.body.pedido_id) || 0, req.usuario.id]
      );
      if (!result.rowCount) return res.status(400).json({ erro: 'Pedido inválido.' });
      pedidoId = result.rows[0].id;
    }
    await pool.query("UPDATE atendimentos SET pedido_id=$1, atualizado_em=now() WHERE id=$2 AND status<>'resolvido'", [pedidoId, req.atendimento.id]);
    res.json({ pedido_id: pedidoId });
  } catch (error) { erro(res, error); }
});

const motivosTriagem = [...motivosFoto, 'Dúvidas sobre a marca e produtos', 'Arrependimento da compra', 'Produto não recebido', 'Outro motivo'];

router.post('/api/atendimentos/:id/triagem', exigirLogin, guard, async (req, res) => {
  const motivo = String(req.body.motivo || '');
  if (req.atendimento.usuario_id != req.usuario.id) return res.sendStatus(403);
  if (!motivosTriagem.includes(motivo)) return res.sendStatus(400);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [chat] } = await client.query('SELECT * FROM atendimentos WHERE id=$1 FOR UPDATE', [req.atendimento.id]);
    if (!chat || chat.oculto_cliente || chat.reembolso_id || chat.status === 'resolvido') {
      await client.query('ROLLBACK');
      return res.sendStatus(409);
    }
    const { rows: [config] } = await client.query('SELECT sem_limites,bloqueado_ate FROM atendimento_excecoes WHERE usuario_id=$1', [req.usuario.id]);
    const recentes = await client.query("SELECT id FROM atendimento_mensagens WHERE autor_id=$1 AND criado_em>now()-interval '10 seconds' LIMIT 5", [req.usuario.id]);
    if ((!config?.sem_limites && recentes.rowCount >= LIMITE_MENSAGENS) || (chat.tipo !== 'reembolso' && config?.bloqueado_ate && new Date(config.bloqueado_ate)>new Date())) {
      await client.query('ROLLBACK');
      return res.status(429).json({ erro: 'Aguarde antes de enviar outra resposta.' });
    }
    const resposta = motivosFoto.includes(motivo)
      ? 'Envie uma foto do produto para nossa equipe analisar.'
      : motivo === 'Dúvidas sobre a marca e produtos'
        ? 'Conheça nossa marca e nossos produtos na página Sobre.'
        : 'Vamos encaminhar sua solicitação à nossa equipe.';
    await client.query('INSERT INTO atendimento_mensagens (atendimento_id,autor_id,mensagem) VALUES ($1,$2,$3),($1,NULL,$4)', [chat.id, req.usuario.id, motivo, resposta]);
    await client.query("UPDATE atendimentos SET atualizado_em=now(), assunto=$2, etapa=$3, status='aberto' WHERE id=$1", [chat.id, motivo, motivosFoto.includes(motivo) ? 'foto' : motivo === 'Dúvidas sobre a marca e produtos' ? 'respondido' : chat.tipo === 'reembolso' ? 'triagem' : 'humano']);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK');
    erro(res, error);
  } finally {
    client.release();
  }
});

router.post('/api/atendimentos/:id/reembolso', exigirLogin, guard, receberFotos, async (req, res) => {
  const motivos = ['Produto com defeito', 'Produto danificado no transporte', 'Produto diferente do solicitado', 'Insatisfação com o produto', 'Produto não recebido', 'Arrependimento da compra', 'Outro motivo'];
  const motivo = String(req.body.motivo || '');
  const detalhes = String(req.body.detalhes || '').trim();
  if (req.atendimento.usuario_id != req.usuario.id || req.atendimento.tipo !== 'reembolso') return res.sendStatus(403);
  if (!motivos.includes(motivo) || !detalhes || detalhes.length > 3000) return res.status(400).json({ erro: 'Informe o motivo e a descrição.' });
  if (motivosFoto.includes(motivo) && !req.files?.length) return res.status(400).json({ erro: 'Envie uma foto do produto.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [pedido] } = await client.query('SELECT * FROM pedidos WHERE id=$1 AND usuario_id=$2 FOR UPDATE', [req.atendimento.pedido_id, req.usuario.id]);
    if (!pedido || pedido.pagamento_ambiente !== 'simulado' || !['pago', 'aprovado'].includes(pedido.pagamento_status) || pedido.producao_status === 'cancelado') {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Pedido não elegível.' });
    }
    const { rows: [chatAtual] } = await client.query('SELECT * FROM atendimentos WHERE id=$1 FOR UPDATE', [req.atendimento.id]);
    if (!chatAtual || chatAtual.oculto_cliente || chatAtual.reembolso_id || chatAtual.status === 'resolvido') {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Atendimento indisponível.' });
    }
    const { rows: [solicitacao] } = await client.query(`
      INSERT INTO solicitacoes_reembolso (pedido_id, usuario_id, motivo, detalhes)
      VALUES ($1, $2, $3, $4) ON CONFLICT (pedido_id) DO UPDATE SET motivo=EXCLUDED.motivo, detalhes=EXCLUDED.detalhes, status='pendente', criado_em=now(), analisado_em=NULL WHERE solicitacoes_reembolso.status='cancelado' RETURNING id
    `, [pedido.id, req.usuario.id, motivo, detalhes]);
    if (!solicitacao) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Já existe uma solicitação para este pedido.' });
    }
    await client.query("UPDATE atendimentos SET reembolso_id=NULL WHERE reembolso_id=$1 AND status='resolvido'", [solicitacao.id]);
    await client.query("UPDATE atendimentos SET reembolso_id=$1, status='aberto', etapa='humano', atualizado_em=now() WHERE id=$2", [solicitacao.id, req.atendimento.id]);
    const { rows: [escolha] } = await client.query('SELECT id,mensagem FROM atendimento_mensagens WHERE atendimento_id=$1 AND autor_id=$2 AND mensagem=ANY($3::text[]) ORDER BY id DESC LIMIT 1', [chatAtual.id, req.usuario.id, motivosTriagem]);
    if (!escolha || escolha.mensagem !== motivo) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Motivo diferente da triagem.' });
    }
    const { rows: [msg] } = escolha && !req.files?.length ? { rows: [escolha] } : await client.query('INSERT INTO atendimento_mensagens (atendimento_id, autor_id, mensagem) VALUES ($1,$2,$3) RETURNING id', [chatAtual.id, req.usuario.id, escolha ? 'Fotos do produto' : motivo]);
    for (const foto of req.files || []) {
      await client.query('INSERT INTO atendimento_anexos (mensagem_id,nome_arquivo,nome_original,mime,conteudo) VALUES ($1,$2,$3,$4,$5)', [msg.id, 'privado', foto.originalname.slice(0,180), foto.mimetype, foto.buffer]);
    }
    await client.query('INSERT INTO atendimento_mensagens (atendimento_id,autor_id,mensagem) VALUES ($1,NULL,$2)', [req.atendimento.id, 'Sua solicitação foi registrada e encaminhada à nossa equipe de atendimento.']);
    await client.query('COMMIT');
    res.status(201).json({ id: solicitacao.id });
  } catch (error) {
    await client.query('ROLLBACK');
    erro(res, error);
  } finally {
    client.release();
  }
});

router.post('/api/atendimentos/:id/fotos', exigirLogin, guard, receberFotos, async (req, res) => {
  if (req.atendimento.usuario_id != req.usuario.id || !req.files?.length) return res.sendStatus(400);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [chat] } = await client.query('SELECT * FROM atendimentos WHERE id=$1 FOR UPDATE', [req.atendimento.id]);
    if (chat.status === 'resolvido' || chat.tipo !== 'geral' || chat.etapa !== 'foto') {
      await client.query('ROLLBACK');
      return res.sendStatus(409);
    }
    const { rows: [msg] } = await client.query('INSERT INTO atendimento_mensagens (atendimento_id,autor_id,mensagem) VALUES ($1,$2,$3) RETURNING id', [chat.id, req.usuario.id, 'Fotos do produto']);
    for (const foto of req.files) {
      await client.query('INSERT INTO atendimento_anexos (mensagem_id,nome_arquivo,nome_original,mime,conteudo) VALUES ($1,$2,$3,$4,$5)', [msg.id, 'privado', foto.originalname.slice(0,180), foto.mimetype, foto.buffer]);
    }
    await client.query('INSERT INTO atendimento_mensagens (atendimento_id,autor_id,mensagem) VALUES ($1,NULL,$2)', [chat.id, 'Sua solicitação foi encaminhada à nossa equipe de atendimento.']);
    await client.query("UPDATE atendimentos SET etapa='humano', atualizado_em=now() WHERE id=$1", [chat.id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (error) { await client.query('ROLLBACK'); erro(res, error); }
  finally { client.release(); }
});

router.get('/api/atendimentos/:id', exigirLogin, guard, async (req, res) => { try { const r = await pool.query(`SELECT m.id,m.autor_id,m.mensagem,m.criado_em, COALESCE((SELECT json_agg(json_build_object('id',a.id,'nome',a.nome_original)) FROM atendimento_anexos a WHERE a.mensagem_id=m.id AND a.conteudo IS NOT NULL),'[]'::json) AS anexos FROM atendimento_mensagens m WHERE atendimento_id=$1 ORDER BY id ASC LIMIT 500`, [req.atendimento.id]); await pool.query('UPDATE atendimento_mensagens SET lida_em=now() WHERE atendimento_id=$1 AND autor_id IS DISTINCT FROM $2 AND lida_em IS NULL', [req.atendimento.id, req.usuario.id]); const financeiro = req.atendimento.reembolso_id ? (await pool.query('SELECT status FROM solicitacoes_reembolso WHERE id=$1', [req.atendimento.reembolso_id])).rows[0] : null; const pedido = req.atendimento.pedido_id ? (await pool.query('SELECT numero FROM pedidos WHERE id=$1', [req.atendimento.pedido_id])).rows[0] : null; res.json({ atendimento: { ...req.atendimento, pedido_numero: pedido?.numero, reembolso_status: financeiro?.status }, mensagens: r.rows }) } catch (e) { erro(res, e) } });
router.post('/api/atendimentos/:id/mensagens', exigirLogin, guard, async (req, res) => {
  if (req.atendimento.tipo === 'reembolso' && !req.atendimento.reembolso_id && req.usuario.tipo !== 'admin') return res.status(409).json({ erro: 'Conclua a triagem primeiro.' });
  const mensagem = String(req.body.mensagem || '').trim();
  if (!mensagem || mensagem.length > 3000) {
    return res.status(400).json({ erro: 'Mensagem deve ter de 1 a 3000 caracteres.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [chatBloqueado] } = await client.query('SELECT * FROM atendimentos WHERE id=$1 FOR UPDATE', [req.atendimento.id]);
    if (!chatBloqueado || chatBloqueado.oculto_cliente || chatBloqueado.status === 'resolvido') {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'Conversa encerrada.' });
    }
    if (chatBloqueado.etapa !== 'humano') {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'O atendimento ainda está na triagem automática.' });
    }
    if (req.usuario.tipo !== 'admin') {
      const excecao = await client.query(
        'SELECT sem_limites, bloqueado_ate FROM atendimento_excecoes WHERE usuario_id=$1',
        [req.usuario.id]
      );
      const config = excecao.rows[0] || {};
      if (config.bloqueado_ate && new Date(config.bloqueado_ate) > new Date()) {
        await client.query('ROLLBACK');
        return res.status(429).json({ erro: 'O envio de mensagens está temporariamente restrito.' });
      }
      if (!config.sem_limites) {
        const recentes = await client.query(`
          SELECT mensagem FROM atendimento_mensagens
          WHERE autor_id=$1 AND criado_em > now() - interval '10 seconds'
          ORDER BY id DESC LIMIT 5
        `, [req.usuario.id]);
        if (recentes.rowCount >= LIMITE_MENSAGENS) {
          await client.query('ROLLBACK');
          return res.status(429).json({ erro: 'Aguarde alguns segundos antes de enviar mais mensagens.' });
        }
        const ultima = await client.query(`
          SELECT mensagem FROM atendimento_mensagens
          WHERE atendimento_id=$1 AND autor_id=$2 ORDER BY id DESC LIMIT 1
        `, [req.atendimento.id, req.usuario.id]);
        if (ultima.rows[0]?.mensagem === mensagem) {
          await client.query('ROLLBACK');
          return res.status(409).json({ erro: 'Esta mensagem já foi enviada.' });
        }
      }
    }
    const inserida = await client.query(`
      INSERT INTO atendimento_mensagens(atendimento_id,autor_id,mensagem)
      VALUES($1,$2,$3) RETURNING id,autor_id,mensagem,criado_em
    `, [req.atendimento.id, req.usuario.id, mensagem]);
    await client.query("UPDATE atendimentos SET atualizado_em=now(), status=$2, etapa='humano' WHERE id=$1",
      [req.atendimento.id, req.usuario.tipo === 'admin' ? 'aguardando_cliente' : 'aberto']);
    await client.query('COMMIT');
    res.status(201).json(inserida.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    erro(res, error);
  } finally {
    client.release();
  }
});

// Exceções são controladas exclusivamente por administradores.
router.post('/api/admin/atendimento/excecoes/:usuarioId', exigirLogin, exigirAdmin, async (req, res) => {
  const usuarioId = id(req.params.usuarioId);
  if (!usuarioId || typeof req.body.sem_limites !== 'boolean') return res.sendStatus(400);
  const dias = req.body.bloqueio_dias;
  if (!Number.isInteger(dias) || ![0, 1, 3, 5, 7].includes(dias)) {
    return res.status(400).json({ erro: 'Período de restrição inválido.' });
  }

  try {
    const resultado = await pool.query(`
      INSERT INTO atendimento_excecoes(usuario_id, sem_limites, bloqueado_ate)
      VALUES($1, $2, CASE WHEN $3::int = 0 THEN NULL ELSE now() + ($3::int * interval '1 day') END)
      ON CONFLICT(usuario_id)
      DO UPDATE SET
        sem_limites = EXCLUDED.sem_limites,
        bloqueado_ate = EXCLUDED.bloqueado_ate
      RETURNING *
    `, [usuarioId, req.body.sem_limites, dias]);
    res.json(resultado.rows[0]);
  } catch (error) {
    erro(res, error);
  }
});

router.post('/api/atendimentos/:id/status', exigirLogin, guard, async (req, res) => {
  const status = req.body?.status;
  const reabrir = status === 'aberto';

  if (status !== 'resolvido' && !(reabrir && req.usuario.tipo === 'admin')) {
    return res.status(403).json({ erro: 'Você não tem permissão para alterar este atendimento.' });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT id FROM usuarios WHERE id=$1 FOR UPDATE', [req.atendimento.usuario_id]);
    const { rows: [chat] } = await client.query(
      'SELECT * FROM atendimentos WHERE id=$1 FOR UPDATE',
      [req.atendimento.id]
    );

    if (!chat) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Atendimento não encontrado.' });
    }

    if (reabrir) {
      const outro = await client.query(
        "SELECT id FROM atendimentos WHERE usuario_id=$1 AND status<>'resolvido' AND id<>$2",
        [chat.usuario_id, chat.id]
      );
      if (outro.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ erro: 'Este cliente já possui um atendimento ativo.' });
      }
    }

    if (chat.status !== status) {
      if (reabrir) {
        await client.query(`
          UPDATE atendimentos
          SET status='aberto', etapa='humano', atualizado_em=now(), oculto_cliente=false
          WHERE id=$1
        `, [chat.id]);
      } else {
        await client.query(`
          UPDATE atendimentos
          SET status='resolvido', atualizado_em=now(), oculto_cliente=false
          WHERE id=$1
        `, [chat.id]);
      }

      const mensagem = reabrir
        ? 'Seu atendimento foi reaberto pela nossa equipe.'
        : 'Seu atendimento foi finalizado. Agradecemos pelo contato!';
      await client.query(
        'INSERT INTO atendimento_mensagens (atendimento_id,autor_id,mensagem) VALUES ($1,NULL,$2)',
        [chat.id, mensagem]
      );
    }

    await client.query('COMMIT');
    res.json({ status });
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Atendimento: falha ao desfazer transação:', rollbackError);
      }
    }
    console.error('Atendimento: alteração de status:', error);

    if (error.code === '23505' && error.constraint === 'idx_atendimento_unico_ativo') {
      return res.status(409).json({ erro: 'Este cliente já possui um atendimento ativo.' });
    }
    if (error.code === '23502' && error.column === 'autor_id') {
      return res.status(500).json({ erro: 'O banco de dados ainda não permite mensagens automáticas. Verifique as migrations de atendimento.' });
    }
    if (error.code === '42703') {
      return res.status(500).json({ erro: 'A estrutura do banco de dados de atendimento está desatualizada. Verifique as migrations.' });
    }
    return res.status(500).json({ erro: 'Não foi possível alterar o status do atendimento. Consulte o terminal do servidor.' });
  } finally {
    if (client) client.release();
  }
});

router.get('/api/admin/atendimento/:id/historico', exigirLogin, exigirAdmin, guard, async (req, res) => {
  try {
    const result = await pool.query("SELECT id, assunto, atualizado_em FROM atendimentos WHERE usuario_id=$1 AND status='resolvido' AND id<>$2 ORDER BY atualizado_em DESC,id DESC", [req.atendimento.usuario_id, req.atendimento.id]);
    res.json(result.rows);
  } catch (error) { erro(res, error); }
});

async function listarAtendimentosAdmin(aba) {
  const resultado = await pool.query(`
    SELECT a.*, u.nome AS cliente, u.email, p.numero AS pedido_numero,
      COALESCE(x.sem_limites, false) AS sem_limites, x.bloqueado_ate,
      CASE WHEN a.etapa = 'humano' AND a.status <> 'resolvido' THEN (
        SELECT COUNT(*)::int FROM atendimento_mensagens m
        JOIN usuarios autor ON autor.id = m.autor_id
        WHERE m.atendimento_id = a.id AND autor.tipo <> 'admin'
          AND m.lida_em IS NULL
      ) ELSE 0 END AS nao_lidas
    FROM atendimentos a
    JOIN usuarios u ON u.id = a.usuario_id
    LEFT JOIN pedidos p ON p.id = a.pedido_id
    LEFT JOIN atendimento_excecoes x ON x.usuario_id = a.usuario_id
    WHERE ($1::boolean AND a.status = 'resolvido')
       OR (NOT $1::boolean AND a.status <> 'resolvido' AND a.etapa = 'humano')
    ORDER BY a.atualizado_em DESC
    LIMIT 200
  `, [aba === 'historico']);
  return resultado.rows;
}

router.get('/api/admin/atendimento/pendentes', exigirLogin, exigirAdmin, async (req, res) => {
  try {
    const resultado = await pool.query(`
      SELECT COUNT(*)::int AS total FROM atendimentos
      WHERE status = 'aberto' AND etapa = 'humano'
    `);
    res.set('Cache-Control', 'no-store').json(resultado.rows[0]);
  } catch (error) {
    erro(res, error);
  }
});

router.get('/api/admin/atendimento/lista', exigirLogin, exigirAdmin, async (req, res) => {
  try {
    const aba = req.query.aba === 'historico' ? 'historico' : 'ativos';
    res.set('Cache-Control', 'no-store').json(await listarAtendimentosAdmin(aba));
  } catch (error) {
    erro(res, error);
  }
});

router.get('/admin/atendimento', exigirLogin, exigirAdmin, async (req, res, next) => {
  try {
    let aba = req.query.aba === 'historico' ? 'historico' : 'ativos';
    if (id(req.query.reembolso_id)) {
      const associado = await pool.query(
        'SELECT status FROM atendimentos WHERE reembolso_id=$1',
        [req.query.reembolso_id]
      );
      if (associado.rows[0]?.status === 'resolvido') aba = 'historico';
    }
    const atendimentos = await listarAtendimentosAdmin(aba);
    res.render('admin/atendimento', { atendimentos, aba });
  } catch (error) {
    next(error);
  }
});
router.get('/api/atendimentos/:id/anexos/:anexo', exigirLogin, guard, async (req, res) => {
  try {
    const { rows: [foto] } = await pool.query('SELECT a.mime,a.conteudo FROM atendimento_anexos a JOIN atendimento_mensagens m ON m.id=a.mensagem_id WHERE a.id=$1 AND m.atendimento_id=$2', [id(req.params.anexo) || 0, req.atendimento.id]);
    if (!foto?.conteudo) return res.sendStatus(404);
    res.set('X-Content-Type-Options', 'nosniff').set('Cache-Control', 'private, no-store').type(foto.mime).send(foto.conteudo);
  } catch (error) { erro(res, error); }
});

router.post('/api/atendimentos/:id/cancelar', exigirLogin, guard, async (req, res) => {
  if (req.atendimento.usuario_id != req.usuario.id || req.atendimento.tipo !== 'reembolso') return res.sendStatus(403);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (req.atendimento.pedido_id) await client.query('SELECT id FROM pedidos WHERE id=$1 FOR UPDATE', [req.atendimento.pedido_id]);
    const { rows: [chat] } = await client.query('SELECT * FROM atendimentos WHERE id=$1 FOR UPDATE', [req.atendimento.id]);
    if (chat.reembolso_id) {
      const cancelada = await client.query(
        "UPDATE solicitacoes_reembolso SET status='cancelado', analisado_em=now() WHERE id=$1 AND status='pendente'",
        [chat.reembolso_id]
      );
      if (!cancelada.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ erro: 'Esta solicitação não está pendente.' });
      }
    }
    await client.query("UPDATE atendimentos SET status='resolvido',atualizado_em=now() WHERE id=$1", [chat.id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (error) { await client.query('ROLLBACK'); erro(res, error); }
  finally { client.release(); }
});
async function encerrarInativos() {
  await pool.query(`WITH encerrados AS (
    UPDATE atendimentos SET status='resolvido', atualizado_em=now()
    WHERE status<>'resolvido' AND reembolso_id IS NULL AND (
      (etapa='respondido' AND atualizado_em < now()-interval '15 minutes') OR
      (etapa IN ('triagem','foto') AND atualizado_em < now()-interval '30 minutes') OR
      (etapa='humano' AND status='aguardando_cliente' AND atualizado_em < now()-interval '48 hours')
    ) RETURNING id
  ) INSERT INTO atendimento_mensagens (atendimento_id,autor_id,mensagem)
    SELECT id,NULL,'Seu atendimento foi finalizado por inatividade.' FROM encerrados`);
}
const verificacaoInatividade = setInterval(() => encerrarInativos().catch(error => console.error('Inatividade:', error)), 60000);
verificacaoInatividade.unref();

export default router;
