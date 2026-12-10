import { confirmarEntrega, itensAvaliaveis, publicarAvaliacao, editarAvaliacao, excluirAvaliacao } from '../services/avaliacaoService.js';
import { apresentarPedido, gruposPedido, statusConjunto, podeEnviar, fluxos, rotulos } from '../services/fluxoPedidoService.js';
import { ambiente, reembolsar, mensagemReembolso, transacao } from '../services/pagamentoService.js';
import pool from '../config/database.js';
import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import Loja from '../models/lojaModel.js';
import armarioController from '../controllers/armarioController.js';
import { csrf, exigirLogin, exigirAdmin } from '../middlewares/acesso.js';
import { apresentarTextoPagamento } from '../utils/apresentacaoPagamento.js';
import { registrarAuditoria } from '../utils/auditoria.js';
import { listarOpcoes, criarOpcao, excluirOpcao, validarOpcao } from '../services/caracteristicasBonecaService.js';

const router = Router();

const tiposPermitidos = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif']
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    const extensao = path.extname(file.originalname).toLowerCase();
    const mimeEsperado = tiposPermitidos.get(extensao);

    if (!mimeEsperado || mimeEsperado !== file.mimetype) {
      return callback(new Error('Envie PNG, JPG, JPEG, WEBP ou GIF.'));
    }

    callback(null, true);
  }
});

const numero = valor => {
  const id = Number(valor);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const moeda = valor => Number(valor).toLocaleString('pt-BR', {
  style: 'currency',
  currency: 'BRL'
});


function detectarTipo(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;

  if (buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return 'image/png';
  }

  if (buffer.length >= 3 && buffer[0] === 0xff &&
    buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }

  if (buffer.length >= 6 &&
    ['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6))) {
    return 'image/gif';
  }

  return null;
}

function imagemValida(arquivo) {
  if (!arquivo) return null;

  const tipoReal = detectarTipo(arquivo.buffer);
  if (!tipoReal || tipoReal !== arquivo.mimetype) {
    throw new Error('Arquivo inválido. Envie PNG, JPG, JPEG, WEBP ou GIF.');
  }

  return arquivo.buffer;
}

function dados(req) {
  const nome = String(req.body.nome || '').trim();
  const descricao = String(req.body.descricao || '').trim();
  const preco = Number(req.body.preco);

  if (!nome || nome.length > 120 || descricao.length > 5000 ||
    !Number.isFinite(preco) || preco < 0 || preco > 99999999) {
    throw new Error('Preencha nome, descrição e preço válidos.');
  }

  let categorizadas = null;
  if (typeof req.body.caracteristicas_lista === 'string') {
    const lista = JSON.parse(req.body.caracteristicas_lista);
    const campos = ['cor_pele','cor_cabelo','cor_olhos','genero','tipo','tamanho','pcd'];
    if (!Array.isArray(lista) || lista.length > 180) throw new Error('Lista de características inválida.');
    for (const campo of campos) req.body[campo] = '';
    const extras = [], vistos = new Set();
    categorizadas = {};
    for (const item of lista) {
      if (!item || typeof item.valor !== 'string' || !item.valor.trim() || item.valor.length > 80 || ![...campos,'extra'].includes(item.campo)) throw new Error('Característica inválida.');
      const valor = item.valor.trim();
      const chave = item.campo+':'+valor.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ');
      if(vistos.has(chave))continue;
      vistos.add(chave);
      const grupo=categorizadas[item.campo] ||= [];
      if(grupo.length>=30 || (['tamanho','pcd'].includes(item.campo)&&grupo.length))throw new Error('Limite de características da categoria excedido.');
      grupo.push(valor);
      if(item.campo==='extra')extras.push(valor);
      else if(grupo.length===1) req.body[item.campo]=valor;
    }
    if (extras.length > 30) throw new Error('Limite de características adicionais excedido.');
    req.body.caracteristicas_extras = extras;
  }
  const caracteristicas = { caracteristicas_categorizadas: categorizadas, caracteristicas_extras: Array.isArray(req.body.caracteristicas_extras) && typeof req.body.caracteristicas_lista === 'string' ? req.body.caracteristicas_extras : null };
  for (const campo of ['cor_pele', 'cor_cabelo', 'cor_olhos', 'genero', 'tipo']) {
    const valor = String(req.body[campo] || '').trim();
    if (valor.length > 80) throw new Error('Característica muito longa.');
    caracteristicas[campo] = valor || null;
  }
  for (const campo of ['tamanho', 'estoque']) {
    const bruto = String(req.body[campo] ?? '').trim();
    const valor = bruto === '' ? null : Number(bruto);
    if (valor !== null && (!Number.isFinite(valor) || (campo === 'tamanho'
      ? valor <= 0 || valor > 9999.99
      : !Number.isInteger(valor) || valor < 0 || valor > 2147483647))) {
      throw new Error('Tamanho ou estoque inválido.');
    }
    caracteristicas[campo] = valor;
  }
  const pcd = req.body.pcd;
  if (pcd && !['sim', 'nao'].includes(pcd)) throw new Error('Opção PCD inválida.');
  caracteristicas.pcd = pcd ? pcd === 'sim' : null;

  return {
    ...caracteristicas,
    nome,
    descricao,
    preco,
    imagem: imagemValida(req.file),
    ativo: req.body.ativo === 'on'
  };
}

function render(res, pagina, variaveis = {}) {
  return res.render(pagina, { moeda, ...variaveis });
}

function erro(res, falha) {
  console.error(falha);
  return res.sendStatus(500);
}

router.get('/favoritos', exigirLogin, async (req, res, next) => {
  try {
    const favoritos = await Loja.favoritos(req.usuario.id);
    res.render('user/favoritos', { favoritos });
  } catch (erro) {
    next(erro);
  }
});

router.post('/api/favoritos/:id', exigirLogin, async (req, res, next) => {
  try {
    const id = numero(req.params.id);
    const boneca = id && await Loja.obter(id);
    if (!boneca || !boneca.ativo) return res.sendStatus(404);
    const favoritado = await Loja.alternarFavorito(req.usuario.id, id);
    res.json({ favoritado });
  } catch (erro) {
    next(erro);
  }
});


router.get('/bonecas', async (req, res) => {
  try {
    render(res, 'user/bonecas', { bonecas: await Loja.listar() });
  } catch (falha) {
    erro(res, falha);
  }
});

router.get('/bonecas/:id/imagem', async (req, res) => {
  try {
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(404);

    const imagem = await Loja.imagem(id);
    if (!imagem) return res.sendStatus(404);

    res.set({
      'Content-Type': detectarTipo(imagem) || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=600'
    }).send(imagem);
  } catch (falha) {
    erro(res, falha);
  }
});

router.get('/avaliacoes/:id/foto', async (req, res) => {
  try {
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(404);

    const { rows: [avaliacao] } = await pool.query('SELECT boneca_id, usuario_id, foto FROM avaliacoes_np WHERE id=$1', [id]);
    if (!avaliacao || (!avaliacao.boneca_id && req.usuario?.tipo !== 'admin' && (!req.usuario || req.usuario.id !== avaliacao.usuario_id))) return res.sendStatus(404);
    const imagem = avaliacao.foto;
    if (!imagem) return res.sendStatus(404);

    res.set({
      'Content-Type': detectarTipo(imagem) || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff'
    }).send(imagem);
  } catch (falha) {
    erro(res, falha);
  }
});

router.get('/bonecas/:id', async (req, res) => {
  try {
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(404);

    const boneca = await Loja.obter(id);
    if (!boneca || !boneca.ativo) return res.sendStatus(404);

    render(res, 'user/bonecaDetalhe', {
      boneca,
      avaliacoes: await Loja.avaliacoes(id),
      favoritado: req.usuario ? await Loja.ehFavorito(req.usuario.id, id) : false
    });
  } catch (falha) {
    erro(res, falha);
  }
});

router.get('/pedidos/:numero/avaliar', exigirLogin, async (req, res, next) => {
  try {
    const { rows: [pedido] } = await pool.query('SELECT * FROM pedidos WHERE numero=$1 AND usuario_id=$2', [req.params.numero, req.usuario.id]);
    if (!pedido) return res.sendStatus(404);
    if (pedido.producao_status !== 'entregue') return res.sendStatus(403);
    const { rows } = await pool.query('SELECT id, item_chave, estrelas, comentario, resposta_admin, foto IS NOT NULL AS tem_foto FROM avaliacoes_np WHERE pedido_id=$1 AND usuario_id=$2', [pedido.id, req.usuario.id]);
    const publicadas = new Map(rows.map(a => [a.item_chave, a]));
    const itens = itensAvaliaveis(pedido).map(i => ({ ...i, avaliacao: publicadas.get(i.chave) }));
    render(res, 'user/publicarAvaliacoes', { pedido, itens, publicada: req.query.publicada === '1' });
  } catch (erro) { next(erro); }
});

router.post('/pedidos/:numero/avaliar', exigirLogin, upload.single('foto'), async (req, res, next) => {
  try {
    if (!req.body._csrf || req.body._csrf !== req.session.csrfToken) return res.sendStatus(403);
    const chave = String(req.body.item_chave || '');
    const comentario = String(req.body.comentario || '').trim();
    const estrelas = Number(req.body.estrelas);
    if (!chave || !comentario || comentario.length > 2000 || req.body.estrelas === '' || !Number.isInteger(estrelas) || estrelas < 0 || estrelas > 5) return res.sendStatus(400);
    if (req.file && detectarTipo(req.file.buffer) !== req.file.mimetype) return res.sendStatus(400);
    const foto = imagemValida(req.file);
    const status = await transacao(c => publicarAvaliacao(c, { numero: req.params.numero, usuarioId: req.usuario.id, nome: req.usuario.nome, chave, estrelas, comentario, foto }));
    if (status !== 201) return res.sendStatus(status);
    res.redirect(303, `/pedidos/${encodeURIComponent(req.params.numero)}/avaliar?publicada=1`);
  } catch (erro) { next(erro); }
});


function retornoAvaliacao(avaliacao, origem) {
  if (origem === 'pedido' && avaliacao.pedido_numero) return `/pedidos/${encodeURIComponent(avaliacao.pedido_numero)}/avaliar`;
  if (avaliacao.boneca_id) return `/bonecas/${avaliacao.boneca_id}#avaliacoes`;
  if (avaliacao.pedido_numero) return `/pedidos/${encodeURIComponent(avaliacao.pedido_numero)}/avaliar`;
  return '/bonecas';
}

router.post('/avaliacoes/:id/editar', exigirLogin, upload.single('foto'), async (req, res, next) => {
  try {
    if (!req.body._csrf || req.body._csrf !== req.session.csrfToken) return res.sendStatus(403);
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(404);
    const comentario = typeof req.body.comentario === 'string' ? req.body.comentario.trim() : '';
    const nota = req.body.estrelas;
    if (!comentario || comentario.length > 2000 || typeof nota !== 'string' || !/^[0-5]$/.test(nota)) return res.sendStatus(400);
    if (req.file && detectarTipo(req.file.buffer) !== req.file.mimetype) return res.sendStatus(400);
    const avaliacao = await editarAvaliacao(pool, { id, usuarioId: req.usuario.id, estrelas: Number(nota), comentario, foto: imagemValida(req.file), removerFoto: req.body.remover_foto === '1' });
    if (!avaliacao) return res.sendStatus(404);
    res.redirect(303, retornoAvaliacao(avaliacao, req.body.origem));
  } catch (erro) { next(erro); }
});

router.post('/avaliacoes/:id/excluir', exigirLogin, csrf, async (req, res, next) => {
  try {
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(404);
    const avaliacao = await excluirAvaliacao(pool, { id, usuarioId: req.usuario.id });
    if (!avaliacao) return res.sendStatus(404);
    res.redirect(303, retornoAvaliacao(avaliacao, req.body.origem));
  } catch (erro) { next(erro); }
});

router.get('/admin/avaliacoes', exigirLogin, exigirAdmin, async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const busca = String(req.query.busca || '').trim().slice(0, 100);
    const status = ['todas', 'pendentes', 'respondidas'].includes(req.query.status) ? req.query.status : 'todas';
    const ordem = ['recentes', 'antigas', 'menores'].includes(req.query.ordem) ? req.query.ordem : 'recentes';
    const filtros = ['(COALESCE(b.nome,a.produto_nome) ILIKE $1 OR a.comentario ILIKE $1 OR COALESCE(u.nome,a.nome) ILIKE $1)'];
    const valores = ['%' + busca + '%']; const nota = Number(req.query.nota);
    if (req.query.nota !== undefined && req.query.nota !== '' && Number.isInteger(nota) && nota >= 0 && nota <= 5) { valores.push(nota); filtros.push('a.estrelas=$' + valores.length) }
    if (status === 'pendentes') filtros.push('a.resposta_admin IS NULL');
    if (status === 'respondidas') filtros.push('a.resposta_admin IS NOT NULL');
    const ordenar = ordem === 'antigas' ? 'a.criado_em ASC' : ordem === 'menores' ? 'a.estrelas ASC,a.criado_em DESC' : 'a.criado_em DESC';
    const avaliacoes = (await pool.query(`SELECT a.id,a.boneca_id,COALESCE(b.nome,a.produto_nome) AS produto,a.usuario_id,COALESCE(u.nome,a.nome) AS cliente,a.estrelas,a.comentario,a.foto IS NOT NULL AS tem_foto,a.criado_em,a.resposta_admin,a.resposta_em FROM avaliacoes_np a LEFT JOIN bonecas_np b ON b.id=a.boneca_id LEFT JOIN usuarios u ON u.id=a.usuario_id WHERE ${filtros.join(' AND ')} ORDER BY ${ordenar} LIMIT 300`, valores)).rows;
    const resumo = (await pool.query('SELECT COUNT(*)::int AS total,COUNT(*) FILTER(WHERE resposta_admin IS NULL)::int AS pendentes,COALESCE(ROUND(AVG(estrelas)::numeric,1),0) AS media FROM avaliacoes_np')).rows[0];
    res.render('admin/avaliacoes', { avaliacoes, resumo, busca, nota: req.query.nota || '', status, ordem });
  } catch (e) { next(e) }
});
router.post('/admin/avaliacoes/:id/responder', exigirLogin, exigirAdmin, csrf, async (req, res, next) => {
  try {
const pool = (await import('../config/database.js')).default; const id = numero(req.params.id), resposta = String(req.body.resposta || '').trim();
    if (!id || !resposta || resposta.length > 2000) return res.status(400).send('Resposta inválida.');
    const result = await pool.query('UPDATE avaliacoes_np SET resposta_admin=$1,resposta_em=NOW() WHERE id=$2', [resposta, id]);
    if (!result.rowCount) return res.sendStatus(404); res.redirect('/admin/avaliacoes');
} catch (e) { next(e) }
});
router.post('/admin/avaliacoes/:id/remover-resposta', exigirLogin, exigirAdmin, csrf, async (req, res, next) => {
  try {
const pool = (await import('../config/database.js')).default; const id = numero(req.params.id); if (!id) return res.sendStatus(400);
    await pool.query('UPDATE avaliacoes_np SET resposta_admin=NULL,resposta_em=NULL WHERE id=$1', [id]); res.redirect('/admin/avaliacoes');
} catch (e) { next(e) }
});


router.get('/admin/clientes', exigirLogin, exigirAdmin, async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const busca = String(req.query.busca || '').slice(0, 100);
    const statusConta = ['ativa', 'bloqueada'].includes(req.query.status) ? req.query.status : '';
    const aba = ['clientes', 'denuncias', 'arquivadas'].includes(req.query.aba) ? req.query.aba : 'clientes';
    const clientes = (await pool.query(`SELECT u.id,u.nome,u.apelido,u.email,u.criado_em,u.bloqueado_em,u.bloqueio_motivo,
   (SELECT COUNT(*)::int FROM denuncias_avaliacoes d WHERE d.denunciado_id=u.id) AS recebidas,
   (SELECT COUNT(*)::int FROM denuncias_avaliacoes d WHERE d.denunciante_id=u.id) AS realizadas
   FROM usuarios u WHERE u.tipo='cliente' AND (u.nome ILIKE $1 OR u.email ILIKE $1 OR u.apelido ILIKE $1)
   AND ($2 = '' OR ($2 = 'ativa' AND u.bloqueado_em IS NULL) OR ($2 = 'bloqueada' AND u.bloqueado_em IS NOT NULL))
   ORDER BY u.criado_em DESC LIMIT 250`, ['%' + busca + '%', statusConta])).rows;
    const denuncias = (await pool.query(`SELECT d.*,a.comentario,a.estrelas,a.boneca_id, autor.nome AS denunciado_nome, reporter.nome AS denunciante_nome
   FROM denuncias_avaliacoes d JOIN avaliacoes_np a ON a.id=d.avaliacao_id
   JOIN usuarios autor ON autor.id=d.denunciado_id JOIN usuarios reporter ON reporter.id=d.denunciante_id
   WHERE d.status = $1 ORDER BY d.criado_em DESC LIMIT 250`, [aba === 'arquivadas' ? 'arquivada' : 'pendente'])).rows;
    res.render('admin/clientes', { clientes, denuncias, busca, aba, statusConta });
  } catch (e) { next(e) }
});
router.post('/admin/clientes/:id/bloqueio', exigirLogin, exigirAdmin, csrf, async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const id = numero(req.params.id), acao = String(req.body.acao || '');
    const motivos = ['fraude', 'seguranca', 'abuso', 'conteudo', 'termos', 'solicitacao'];
    if (!id || !['bloquear', 'desbloquear'].includes(acao) || acao === 'bloquear' && !motivos.includes(req.body.motivo)) return res.sendStatus(400);
    await pool.query(`UPDATE usuarios SET bloqueado_em=CASE WHEN $1='bloquear' THEN NOW() ELSE NULL END,
   bloqueio_motivo=CASE WHEN $1='bloquear' THEN $2 ELSE NULL END,
   bloqueio_detalhes=CASE WHEN $1='bloquear' THEN $3 ELSE NULL END WHERE id=$4 AND tipo='cliente'`,
      [acao, acao === 'bloquear' ? req.body.motivo : null, String(req.body.detalhes || '').slice(0, 200), id]);
    res.redirect('/admin/clientes');
  } catch (e) { next(e) }
});
router.post('/avaliacoes/:id/denunciar', exigirLogin, csrf, async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const id = numero(req.params.id), motivo = String(req.body.motivo || ''), detalhes = String(req.body.detalhes || '');
    if (!id || !['spam', 'ofensa', 'assedio', 'discriminacao', 'improprio', 'outro'].includes(motivo) || detalhes.length > 50) return res.sendStatus(400);
    const avaliacao = (await pool.query('SELECT usuario_id,boneca_id FROM avaliacoes_np WHERE id=$1', [id])).rows[0];
    if (!avaliacao || !avaliacao.usuario_id || avaliacao.usuario_id === req.usuario.id) return res.sendStatus(403);
    await pool.query(`INSERT INTO denuncias_avaliacoes(avaliacao_id,denunciante_id,denunciado_id,motivo,detalhes)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT(avaliacao_id,denunciante_id) DO NOTHING`, [id, req.usuario.id, avaliacao.usuario_id, motivo, detalhes]);
    res.redirect('/bonecas/' + avaliacao.boneca_id + '#avaliacoes');
  } catch (e) { next(e) }
});
router.post('/admin/denuncias/:id/desarquivar', exigirLogin, exigirAdmin, csrf, async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(400);
    const resultado = await pool.query(`UPDATE denuncias_avaliacoes SET status='pendente',analisado_em=NULL,administrador_id=NULL
  WHERE id=$1 AND status='arquivada' RETURNING id`, [id]);
    if (!resultado.rowCount) return res.sendStatus(409);
    res.redirect('/admin/clientes?aba=arquivadas');
  } catch (e) { next(e) }
});

router.post('/admin/denuncias/:id/decisao', exigirLogin, exigirAdmin, csrf, async (req, res, next) => {
  const pool = (await import('../config/database.js')).default, client = await pool.connect();
  try {
    const id = numero(req.params.id), decisao = String(req.body.decisao || '');
    if (!id || !['arquivada', 'removida'].includes(decisao)) return res.sendStatus(400);
    await client.query('BEGIN');
    const d = (await client.query('SELECT avaliacao_id FROM denuncias_avaliacoes WHERE id=$1 AND status=$2 FOR UPDATE', [id, 'pendente'])).rows[0];
    if (!d) { await client.query('ROLLBACK'); return res.sendStatus(409) }
    await client.query('UPDATE denuncias_avaliacoes SET status=$1,analisado_em=NOW(),administrador_id=$2 WHERE id=$3', [decisao, req.usuario.id, id]);
    if (decisao === 'removida') await client.query('DELETE FROM avaliacoes_np WHERE id=$1', [d.avaliacao_id]);
    await client.query('COMMIT'); res.redirect('/admin/clientes?aba=denuncias');
  } catch (e) { await client.query('ROLLBACK'); next(e) } finally { client.release() }
});

router.use('/admin', exigirLogin, exigirAdmin);
router.get('/admin', async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const periodo = req.query.periodo === '12' ? 12 : 6;
    const [
      resumo,
      recentes,
      receita,
      tipos,
      maisVendidos,
      maisEscolhidos,
      entregues,
      atividades
    ] = await Promise.all([
      pool.query(`SELECT
        (SELECT COUNT(*)::int FROM pedidos) AS pedidos,
        (SELECT COUNT(*)::int FROM pedidos WHERE pagamento_ambiente = 'teste' AND stripe_expira_em IS NOT NULL AND pagamento_status = 'pago') AS pagos,
        (SELECT COALESCE(SUM(total), 0)::numeric FROM pedidos WHERE pagamento_ambiente = 'teste' AND stripe_expira_em IS NOT NULL AND pagamento_status = 'pago') AS faturamento,
        (SELECT COUNT(*)::int FROM pedidos WHERE pagamento_ambiente='teste' AND stripe_expira_em IS NOT NULL AND pagamento_status IN ('aguardando','pendente')) AS pendentes,
        (SELECT COUNT(*)::int FROM bonecas_np WHERE ativo = TRUE) AS bonecas,
        (SELECT COUNT(*)::int FROM itens) AS itens,
        (SELECT COUNT(*)::int FROM usuarios WHERE tipo = 'cliente') AS clientes,
        (SELECT COUNT(*)::int FROM pedidos WHERE producao_status = 'entregue') AS entregues`),
      pool.query(`SELECT numero, cliente_nome, tipo, total, pagamento_status,
        producao_status, pagamento_ambiente, criado_em FROM pedidos
        ORDER BY criado_em DESC, id DESC LIMIT 8`),
      pool.query(`SELECT TO_CHAR(meses.mes, 'MM/YY') AS rotulo,
        COALESCE(SUM(p.total), 0)::numeric AS total
        FROM generate_series(
          date_trunc('month', CURRENT_DATE) - ($1::int - 1) * INTERVAL '1 month',
          date_trunc('month', CURRENT_DATE),
          INTERVAL '1 month'
        ) AS meses(mes)
        LEFT JOIN pedidos p ON p.criado_em >= meses.mes
          AND p.criado_em < meses.mes + INTERVAL '1 month'
          AND p.pagamento_ambiente = 'teste' AND p.stripe_expira_em IS NOT NULL AND p.pagamento_status = 'pago'
        GROUP BY meses.mes ORDER BY meses.mes`, [periodo]),
      pool.query(`SELECT tipo, COUNT(*)::int AS quantidade,
        COALESCE(SUM(total), 0)::numeric AS faturamento
        FROM pedidos WHERE pagamento_ambiente = 'teste' AND stripe_expira_em IS NOT NULL AND pagamento_status = 'pago'
        GROUP BY tipo`),
      pool.query(`SELECT item->>'nome' AS nome,
        SUM(COALESCE((item->>'quantidade')::int, 1))::int AS quantidade
        FROM pedidos p CROSS JOIN LATERAL jsonb_array_elements(p.itens) AS item
        WHERE (p.tipo = 'np' OR (p.tipo='misto' AND item->>'tipo'='np')) AND p.pagamento_ambiente = 'teste' AND p.stripe_expira_em IS NOT NULL AND p.pagamento_status = 'pago'
        GROUP BY item->>'nome' ORDER BY quantidade DESC, nome ASC LIMIT 5`),
      pool.query(`SELECT item->>'nome' AS nome,
        SUM(COALESCE((item->>'quantidade')::int, 1))::int AS quantidade
        FROM pedidos p CROSS JOIN LATERAL jsonb_array_elements(p.itens) AS item
        WHERE (p.tipo = 'personalizada' OR (p.tipo='misto' AND item->>'tipo'='personalizada')) AND p.pagamento_ambiente = 'teste' AND p.stripe_expira_em IS NOT NULL AND p.pagamento_status = 'pago'
        GROUP BY item->>'nome' ORDER BY quantidade DESC, nome ASC LIMIT 5`),
      pool.query(`SELECT numero, cliente_nome, tipo, total, entregue_em
        FROM pedidos WHERE producao_status = 'entregue'
        ORDER BY entregue_em DESC NULLS LAST, id DESC LIMIT 8`),
      pool.query(`SELECT acao, descricao, responsavel, criado_em FROM (
          SELECT a.acao::text AS acao, a.descricao,
            COALESCE(u.nome, 'Conta removida') AS responsavel, a.criado_em
          FROM auditoria_admin a
          LEFT JOIN usuarios u ON u.id = a.administrador_id
          UNION ALL
          SELECT 'Pagamento'::text AS acao,
            CONCAT('Pedido ', p.numero, ': ', h.status_anterior, ' → ', h.status_novo) AS descricao,
            COALESCE(u.nome, 'Sistema') AS responsavel, h.criado_em
          FROM pagamento_historico h
          JOIN pedidos p ON p.id = h.pedido_id
          LEFT JOIN usuarios u ON u.id = h.administrador_id
        ) historico ORDER BY criado_em DESC LIMIT 12`)
    ]);

    res.render('admin/painel', {
      indicadores: resumo.rows[0],
      recentes: recentes.rows,
      receitaMensal: receita.rows,
      vendasPorTipo: tipos.rows,
      maisVendidos: maisVendidos.rows,
      maisEscolhidos: maisEscolhidos.rows,
      entregues: entregues.rows,
      atividades: atividades.rows,
      periodo,
      moeda
    });
  } catch (erro) {
    next(erro);
  }
});

router.get('/admin/administradores', async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const { rows: administradores } = await pool.query(`
      SELECT id, nome, email, criado_em, bloqueado_em
      FROM usuarios WHERE tipo = 'admin'
      ORDER BY criado_em ASC, id ASC
    `);
    res.render('admin/administradores', {
      administradores,
      mensagem: String(req.query.msg || ''),
      moeda
    });
  } catch (erro) {
    next(erro);
  }
});

router.post('/admin/administradores/adicionar', csrf, async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 255);
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return res.redirect('/admin/administradores?msg=invalido');
    }

    const { rows } = await pool.query(
      'SELECT id, nome, tipo FROM usuarios WHERE email = $1', [email]
    );
    const conta = rows[0];
    if (!conta) return res.redirect('/admin/administradores?msg=inexistente');
    if (conta.tipo === 'admin') return res.redirect('/admin/administradores?msg=existente');

    const atualizado = await pool.query(
      `UPDATE usuarios SET tipo = 'admin'
       WHERE id = $1 AND tipo = 'cliente' RETURNING id`, [conta.id]
    );
    if (!atualizado.rowCount) return res.redirect('/admin/administradores?msg=existente');

    await registrarAuditoria(
      req.usuario.id, 'Administrador adicionado', 'usuarios', conta.id,
      `Permissão administrativa concedida a ${conta.nome}.`
    );
    res.redirect('/admin/administradores?msg=adicionado');
  } catch (erro) {
    next(erro);
  }
});

router.post('/admin/administradores/:id/remover', csrf, async (req, res, next) => {
  const id = numero(req.params.id);
  if (!id) return res.sendStatus(400);
  if (id === req.usuario.id) return res.redirect('/admin/administradores?msg=protegido');

  const pool = (await import('../config/database.js')).default;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE usuarios IN SHARE ROW EXCLUSIVE MODE');
    const { rows } = await client.query(
      `SELECT id, nome FROM usuarios WHERE id = $1 AND tipo = 'admin'`, [id]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.redirect('/admin/administradores?msg=nao_encontrado');
    }
    const quantidade = await client.query(
      `SELECT COUNT(*)::int AS total FROM usuarios WHERE tipo = 'admin'`
    );
    if (quantidade.rows[0].total <= 1) {
      await client.query('ROLLBACK');
      return res.redirect('/admin/administradores?msg=ultimo');
    }
    await client.query(`UPDATE usuarios SET tipo = 'cliente' WHERE id = $1`, [id]);
    await client.query('COMMIT');

    await registrarAuditoria(
      req.usuario.id, 'Administrador removido', 'usuarios', id,
      `Permissão administrativa removida de ${rows[0].nome}.`
    );
    res.redirect('/admin/administradores?msg=removido');
  } catch (erro) {
    await client.query('ROLLBACK').catch(() => {});
    next(erro);
  } finally {
    client.release();
  }
});


router.get('/admin/pagamentos', async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const aba = ['visao', 'transacoes', 'reembolsos'].includes(req.query.aba) ? req.query.aba : 'visao';
    const status = ['pago', 'aprovado', 'aguardando', 'pendente', 'recusado', 'reembolsado','expirado'].includes(req.query.status) ? req.query.status : '';
    const busca = String(req.query.busca || '').trim().slice(0, 100);
    const inicio = /^\d{4}-\d{2}-\d{2}$/.test(req.query.inicio || '') ? req.query.inicio : '';
    const fim = /^\d{4}-\d{2}-\d{2}$/.test(req.query.fim || '') ? req.query.fim : '';
    const pagina = Math.max(1, Math.min(100000, parseInt(req.query.pagina, 10) || 1));
    const periodo = req.query.periodo === '12' ? 12 : 6;
    const filtros = [status, `%${busca}%`, inicio || null, fim || null];
    const where = `($1 = '' OR pagamento_status = $1) AND
      ($2 = '%%' OR numero ILIKE $2 OR cliente_nome ILIKE $2 OR cliente_email ILIKE $2) AND
      ($3::date IS NULL OR criado_em >= $3::date) AND
      ($4::date IS NULL OR criado_em < ($4::date + INTERVAL '1 day'))`;
    const [resumo, contagem, lista, historico, solicitacoes, receitaResultado, statusResultado] = await Promise.all([
      pool.query(`SELECT
        COALESCE(SUM(total) FILTER (WHERE pagamento_status IN ('pago','aprovado')),0) AS recebido,
        COALESCE(SUM(total) FILTER (WHERE pagamento_status IN ('aguardando','pendente')),0) AS pendente,
        COALESCE(SUM(total) FILTER (WHERE pagamento_status = 'reembolsado'),0) AS reembolsado,
        COUNT(*) FILTER (WHERE pagamento_status IN ('pago','aprovado'))::int AS aprovados
        FROM pedidos WHERE pagamento_ambiente = 'teste' AND stripe_expira_em IS NOT NULL`),
      pool.query(`SELECT COUNT(*)::int AS total FROM pedidos WHERE ${where}`, filtros),
      pool.query(`SELECT id, numero, cliente_nome, cliente_email, total, pagamento_metodo, pagamento_status, pagamento_ambiente, pago_em, criado_em
        FROM pedidos WHERE ${where} ORDER BY criado_em DESC, id DESC LIMIT 20 OFFSET $5`, [...filtros, (pagina - 1) * 20]),
      pool.query(`SELECT h.*, p.numero, p.cliente_nome FROM pagamento_historico h JOIN pedidos p ON p.id=h.pedido_id ORDER BY h.criado_em DESC, h.id DESC LIMIT 100`),
      pool.query(`SELECT s.*, p.numero, p.cliente_nome, p.cliente_email, p.total, p.pagamento_ambiente, p.stripe_expira_em FROM solicitacoes_reembolso s JOIN pedidos p ON p.id=s.pedido_id ORDER BY s.criado_em DESC LIMIT 100`),
      pool.query(`WITH meses AS (
        SELECT generate_series(
          date_trunc('month', CURRENT_DATE) - ($1::int - 1) * INTERVAL '1 month',
          date_trunc('month', CURRENT_DATE), INTERVAL '1 month'
        )::date AS mes
      )
      SELECT to_char(meses.mes, 'MM/YYYY') AS rotulo,
           COALESCE(SUM(p.total) FILTER (WHERE p.pagamento_status IN ('pago', 'aprovado')), 0) AS total
      FROM meses LEFT JOIN pedidos p
        ON p.pagamento_ambiente='teste' AND p.stripe_expira_em IS NOT NULL AND p.pago_em >= meses.mes AND p.pago_em < meses.mes + INTERVAL '1 month'
      GROUP BY meses.mes ORDER BY meses.mes`, [periodo]),
      pool.query(`SELECT CASE
        WHEN pagamento_status IN ('pago', 'aprovado') THEN 'Aprovados'
        WHEN pagamento_status IN ('aguardando', 'pendente') THEN 'Pendentes'
        WHEN pagamento_status = 'recusado' THEN 'Recusados'
        WHEN pagamento_status = 'expirado' THEN 'Expirados'
        WHEN pagamento_status = 'reembolsado' THEN 'Reembolsados'
        ELSE 'Outros' END AS status, COUNT(*)::int AS quantidade
        FROM pedidos
        WHERE pagamento_ambiente='teste' AND stripe_expira_em IS NOT NULL AND criado_em >= date_trunc('month', CURRENT_DATE) - ($1::int - 1) * INTERVAL '1 month'
          AND criado_em < date_trunc('month', CURRENT_DATE) + INTERVAL '1 month'
        GROUP BY 1`, [periodo])
    ]);
    res.render('admin/pagamentos', {
      aba, status, busca, inicio, fim, pagina, periodo,
      receitaMensal: receitaResultado.rows, statusGrafico: statusResultado.rows,
      paginas: Math.max(1, Math.ceil(contagem.rows[0].total / 20)),
      indicadores: resumo.rows[0], transacoes: lista.rows, historico: historico.rows.map(h => ({...h, observacao: apresentarTextoPagamento(h.observacao)})), solicitacoes: solicitacoes.rows, moeda,
      mensagem: ['aprovado', 'recusado', 'reembolsado'].includes(req.query.msg) ? req.query.msg : ''
    });
  } catch (erro) { next(erro); }
});

router.post('/admin/pagamentos/reembolsos/:id/decisao', exigirAdmin, csrf, async (req,res,next) => {
  try {
    const id = numero(req.params.id);
    const decisao = String(req.body.decisao || '');
    if (!id || !['aprovado','recusado'].includes(decisao)) return res.sendStatus(400);
    if (decisao === 'aprovado') await reembolsar(id,req.usuario.id);
    else await transacao(async c => {
      const r = await c.query("UPDATE solicitacoes_reembolso SET status='recusado',analisado_em=now() WHERE id=$1 AND status='pendente' AND EXISTS (SELECT 1 FROM pedidos p WHERE p.id=solicitacoes_reembolso.pedido_id AND (p.pagamento_ambiente='simulado' OR (p.pagamento_ambiente='teste' AND p.stripe_expira_em IS NOT NULL))) RETURNING id",[id]);
      if (!r.rowCount) throw Object.assign(new Error('Solicitação não disponível.'),{publico:true,code:409});
      await mensagemReembolso(c,id,'Sua solicitação de reembolso foi recusada. Responda a este e-mail para mais informações.');
    });
    res.redirect('/admin/pagamentos?aba=reembolsos');
  } catch(e) { if(e.publico) return res.status(e.code).send(e.message); next(e); }
});

router.get('/admin/pagamentos/exportar', async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const { rows } = await pool.query(`SELECT numero, cliente_nome, cliente_email, total, pagamento_metodo, pagamento_status, pagamento_ambiente, criado_em, pago_em FROM pedidos ORDER BY criado_em DESC`);
    const csv = [['Pedido', 'Cliente', 'Email', 'Valor (BRL)', 'Metodo', 'Status', 'Ambiente', 'Criado em', 'Pago em'], ...rows.map(p => [p.numero, p.cliente_nome, p.cliente_email, p.total, p.pagamento_metodo, p.pagamento_status, p.pagamento_ambiente, p.criado_em?.toISOString(), p.pago_em?.toISOString()])]
      .map(linha => linha.map(valor => '"' + String(valor ?? '').replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""') + '"').join(';')).join('\r\n');
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="malbidoll-pagamentos.csv"');
    res.send('\uFEFF' + csv);
  } catch (erro) { next(erro); }
});

router.get('/admin/pedidos', async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const tipo = ['np','personalizada','misto'].includes(req.query.tipo) ? req.query.tipo : '';
    const status = String(req.query.status || '');
    const busca = String(req.query.busca || '').trim().slice(0, 100);
    const pagina = Math.max(1, Math.min(100000, Number.parseInt(req.query.pagina, 10) || 1));
    const pagamento = ['pago','aprovado'].includes(req.query.pagamento) ? req.query.pagamento : '';
    const filtros = [tipo, status, `%${busca}%`, ambiente(), pagamento];
    const where = `
      ($1 = '' OR tipo = $1 OR (tipo = 'misto' AND $1 IN ('np','personalizada')))
      AND pagamento_status IN ('pago','aprovado')
      AND (pagamento_ambiente = 'simulado' OR (pagamento_ambiente = $4 AND stripe_expira_em IS NOT NULL))
      AND NOT EXISTS (
        SELECT 1 FROM solicitacoes_reembolso s
        WHERE s.pedido_id = pedidos.id
        AND s.status IN ('processando','falha')
      )
      AND producao_status NOT IN ('enviado','entregue','cancelado')
      AND ($2 = '' OR producao_status = $2)
      AND ($3 = '%%' OR numero ILIKE $3 OR cliente_nome ILIKE $3)
      AND ($5 = '' OR pagamento_status = $5)`;
    const total = await pool.query(`SELECT COUNT(*)::int AS total FROM pedidos WHERE ${where}`, filtros);
    const resultado = await pool.query(`SELECT * FROM pedidos WHERE ${where} ORDER BY criado_em ASC, id ASC LIMIT 20 OFFSET $6`, [...filtros, (pagina - 1) * 20]);
    res.render('admin/pedidos', {
      pedidos: resultado.rows.map(apresentarPedido),
      tipo,
      status,
      busca,
      pagina,
      rotulos,
      pagamento,
      paginas: Math.max(1, Math.ceil(total.rows[0].total / 20)),
      moeda
    });
  } catch (erro) {
    next(erro);
  }
});

router.post('/admin/pedidos/:id/status', csrf, async (req, res, next) => {
  try {
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(400);
    await transacao(async c => {
      const p = (await c.query('SELECT * FROM pedidos WHERE id=$1 FOR UPDATE',[id])).rows[0];
      const falha = msg => { throw Object.assign(new Error(msg),{publico:true,code:409}); };
      if (!p || !(p.pagamento_ambiente==='simulado'||(p.pagamento_ambiente==='teste'&&p.stripe_expira_em)) || !['pago','aprovado'].includes(p.pagamento_status) || ['enviado','entregue','cancelado'].includes(p.producao_status)) falha('Pedido indisponível para alteração.');
      if ((await c.query("SELECT 1 FROM solicitacoes_reembolso WHERE pedido_id=$1 AND status IN ('pendente','aprovado','processando','falha')",[id])).rowCount) falha('Existe uma solicitação de reembolso em andamento.');
      const grupos=gruposPedido(p);
      if(req.body.confirmar_envio==='sim') {
        if(!podeEnviar(p)) falha('O envio exige todos os itens na etapa fiscal e o prazo mínimo cumprido.');
        await c.query("UPDATE pedidos SET producao_status='enviado',etapa_producao=$2,edicao_bloqueada=true,enviado_em=now() WHERE id=$1",[id,fluxos[p.tipo].indexOf('enviado')]);
      } else {
        const grupo=grupos.find(g=>g.chave===req.body.grupo);
        const etapa=Number(req.body.etapa);
        if(!grupo || !Number.isInteger(etapa) || etapa!==grupo.etapa+1 || etapa>grupo.limite) falha('Etapa inválida ou já alterada. Atualize a página.');
        const etapas=Object.fromEntries(grupos.map(g=>[g.chave,g.chave===grupo.chave?etapa:g.etapa]));
        const status=statusConjunto(p,grupos.map(g=>({...g,etapa:etapas[g.chave]})));
        await c.query('UPDATE pedidos SET etapas_itens=$2,producao_status=$3,etapa_producao=$4,edicao_bloqueada=true WHERE id=$1',[id,JSON.stringify(etapas),status,fluxos[p.tipo].indexOf(status)]);
      }
    });
    await registrarAuditoria(req.usuario.id,'Produção atualizada','pedidos',id,`Andamento do pedido #${id} atualizado.`);
    res.redirect('/admin/pedidos');
  } catch(e) { if(e.publico) return res.status(e.code).send(e.message); next(e); }
});

router.get('/admin/entregas', async (req, res, next) => {
  try {
    const pool = (await import('../config/database.js')).default;
    const resultado = await pool.query(`SELECT * FROM pedidos WHERE producao_status IN ('enviado', 'entregue')
      ORDER BY enviado_em ASC NULLS LAST, id ASC`);
    res.render('admin/entregas', {
      emAndamento: resultado.rows.filter(p => p.producao_status === 'enviado'),
      historico: resultado.rows.filter(p => p.producao_status === 'entregue'), moeda
    });
  } catch (erro) { next(erro); }
});

router.post('/admin/entregas/:id/entregue', csrf, async (req, res, next) => {
  try {
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(400);
    const entregue = await transacao(c => confirmarEntrega(c, { id, origem: 'administrador' }));
    if (entregue) {
      await registrarAuditoria(req.usuario.id, 'Entrega confirmada', 'pedidos', id, `Entrega confirmada para o pedido ${entregue.numero}.`);
    }
    res.redirect('/admin/entregas?aba=historico');
  } catch (erro) { next(erro); }
});

function dadosMateria(b) {
  const nome=String(b.nome||'').trim(), categoria=String(b.categoria||'').trim(), unidade=String(b.unidade||''), observacoes=String(b.observacoes||'').trim();
  const validar=v=>typeof v==='string' && /^\d{1,11}(?:[.,]\d{1,3})?$/.test(v.trim()) && (unidade!=='un'||Number(v.replace(',','.'))%1===0);
  if(!nome||nome.length>120||!categoria||categoria.length>80||observacoes.length>500||!['un','g','kg','m','cm','ml','l'].includes(unidade)||!validar(b.quantidade)||!validar(b.estoque_minimo))throw new Error('Informe dados e quantidades válidos.');
  return [nome,categoria,unidade,b.quantidade.replace(',','.'),b.estoque_minimo.replace(',','.'),observacoes];
}
router.get('/admin/estoque/materias-primas',async(req,res,next)=>{
 try {
  const busca=String(req.query.busca||'').slice(0,120), filtro=['todos','baixo','esgotado','disponivel'].includes(req.query.filtro)?req.query.filtro:'todos';
  const {rows}=await pool.query(`SELECT * FROM materias_primas WHERE ($1='' OR nome ILIKE '%'||$1||'%' OR categoria ILIKE '%'||$1||'%') AND ($2='todos' OR ($2='baixo' AND quantidade>0 AND quantidade<=estoque_minimo) OR ($2='esgotado' AND quantidade=0) OR ($2='disponivel' AND quantidade>estoque_minimo)) ORDER BY nome,id`,[busca,filtro]);
  res.render('admin/materiasPrimas',{materias:rows,busca,filtro,mensagem:{ok:'Matéria-prima salva.',excluida:'Matéria-prima excluída.',conflito:'Registro alterado ou inexistente. Confira os dados.',duplicada:'Já existe matéria-prima com esse nome e categoria.',vinculada:'Não é possível excluir uma matéria-prima vinculada a outros registros.',invalida:'Dados inválidos.'}[req.query.msg]||''});
 }catch(e){next(e);}
});
router.post('/admin/estoque/materias-primas',csrf,async(req,res,next)=>{
 try {let dados;try{dados=dadosMateria(req.body);}catch{return res.redirect('/admin/estoque/materias-primas?msg=invalida');}await pool.query('INSERT INTO materias_primas(nome,categoria,unidade,quantidade,estoque_minimo,observacoes) VALUES($1,$2,$3,$4,$5,$6)',dados);res.redirect('/admin/estoque/materias-primas?msg=ok');}catch(e){if(e.code==='23505')return res.redirect('/admin/estoque/materias-primas?msg=duplicada');next(e);}
});
router.post('/admin/estoque/materias-primas/:id/editar',csrf,async(req,res,next)=>{
 try {const id=numero(req.params.id),versao=Number(req.body.versao);if(!id||!Number.isInteger(versao)||versao<0)return res.sendStatus(400);let dados;try{dados=dadosMateria(req.body);}catch{return res.redirect('/admin/estoque/materias-primas?msg=invalida');}const r=await pool.query('UPDATE materias_primas SET nome=$1,categoria=$2,unidade=$3,quantidade=$4,estoque_minimo=$5,observacoes=$6,versao=versao+1 WHERE id=$7 AND versao=$8',[...dados,id,versao]);res.redirect('/admin/estoque/materias-primas?msg='+(r.rowCount?'ok':'conflito'));}catch(e){if(e.code==='23505')return res.redirect('/admin/estoque/materias-primas?msg=duplicada');next(e);}
});
router.post('/admin/estoque/materias-primas/:id/excluir',csrf,async(req,res,next)=>{
 try {const id=numero(req.params.id),versao=Number(req.body.versao);if(!id||!Number.isInteger(versao)||versao<0)return res.sendStatus(400);const r=await pool.query('DELETE FROM materias_primas WHERE id=$1 AND versao=$2',[id,versao]);res.redirect('/admin/estoque/materias-primas?msg='+(r.rowCount?'excluida':'conflito'));}catch(e){if(e.code==='23503')return res.redirect('/admin/estoque/materias-primas?msg=vinculada');next(e);}
});

router.get('/admin/estoque', async (req,res,next)=>{
  try {
    const busca=typeof req.query.busca==='string'?req.query.busca.slice(0,120):'';
    const filtro=['todos','disponivel','baixo','esgotado'].includes(req.query.filtro)?req.query.filtro:'todos';
    const produtos=(await pool.query('SELECT id,nome,ativo,estoque,estoque_reservado,estoque_fisico,estoque_minimo FROM bonecas_np ORDER BY nome,id')).rows;
    const resumo={livre:produtos.reduce((a,b)=>a+b.estoque,0),reservado:produtos.reduce((a,b)=>a+b.estoque_reservado,0),baixo:produtos.filter(b=>b.estoque>0&&b.estoque<=b.estoque_minimo).length,esgotado:produtos.filter(b=>b.estoque===0).length};
    const visiveis=produtos.filter(b=>b.nome.toLocaleLowerCase('pt-BR').includes(busca.toLocaleLowerCase('pt-BR')) && (filtro==='todos'||(filtro==='disponivel'&&b.estoque>0)||(filtro==='baixo'&&b.estoque>0&&b.estoque<=b.estoque_minimo)||(filtro==='esgotado'&&b.estoque===0)));
    const historico=(await pool.query('SELECT * FROM movimentacoes_estoque ORDER BY id DESC LIMIT 100')).rows;
    res.render('admin/estoque',{produtos:visiveis,resumo,historico,busca,filtro,mensagem:req.query.msg==='ok'?'Estoque atualizado.':req.query.msg==='conflito'?'Saldo alterado ou insuficiente. Confira os valores e tente novamente.':''});
  }catch(e){next(e);}
});
router.post('/admin/estoque/:id',csrf,async(req,res,next)=>{
  try {
    const id=numero(req.params.id), delta=Number(req.body.delta), minimo=Number(req.body.minimo), saldo=Number(req.body.saldo), minimoAnterior=Number(req.body.minimo_anterior);
    if(!id || !/^-?\d+$/.test(String(req.body.delta)) || !/^\d+$/.test(String(req.body.minimo)) || !Number.isSafeInteger(delta)||Math.abs(delta)>2147483647||!Number.isSafeInteger(minimo)||minimo>2147483647||!/^\d+$/.test(String(req.body.saldo))||!/^\d+$/.test(String(req.body.minimo_anterior))||!Number.isInteger(saldo)||saldo>2147483647||!Number.isInteger(minimoAnterior)||minimoAnterior>2147483647) return res.sendStatus(400);
    const q=await pool.query('UPDATE bonecas_np SET estoque=(estoque::bigint+$2::bigint)::int, estoque_minimo=$3 WHERE id=$1 AND estoque=$4 AND estoque_minimo=$5 AND estoque::bigint+$2::bigint BETWEEN 0 AND 2147483647 RETURNING id',[id,delta,minimo,saldo,minimoAnterior]);
    res.redirect('/admin/estoque?msg='+(q.rowCount?'ok':'conflito'));
  }catch(e){next(e);}
});
router.get('/admin/bonecas', async (req, res) => {
  try {
    render(res, 'admin/bonecas', {
      bonecas: await Loja.listar(false),
      caracteristicas: await listarOpcoes(pool),
      mensagem: req.query.msg || ''
    });
  } catch (falha) {
    erro(res, falha);
  }
});


router.post('/admin/bonecas/caracteristicas/criar', csrf, async (req,res) => {
  let opcao;
  try { opcao=validarOpcao(req.body); } catch(e) { return res.status(400).json({erro:e.message}); }
  try { return res.json(await criarOpcao(pool,opcao)); }
  catch(e) { console.error(e); return res.status(500).json({erro:'Erro interno.'}); }
});
router.post('/admin/bonecas/caracteristicas/excluir', csrf, async (req,res) => {
  let opcao;
  try { opcao=validarOpcao(req.body); } catch(e) { return res.status(400).json({erro:e.message}); }
  try {
    await excluirOpcao(pool,opcao);
    return res.json({ok:true});
  } catch(e) {
    console.error(e);
    return res.status(500).json({erro:'Erro interno.'});
  }
});

router.post('/admin/bonecas', upload.single('imagem'), csrf, async (req, res) => {
  try {
    const boneca = dados(req);
    if (!boneca.imagem) return res.status(400).send('Imagem obrigatória no cadastro.');

    const criada = await Loja.criar(boneca);
    await registrarAuditoria(
      req.usuario.id, 'Boneca cadastrada', 'bonecas_np', criada.id,
      `Boneca pronta cadastrada: ${boneca.nome}.`
    );
    res.redirect('/admin/bonecas?msg=criada');
  } catch (falha) {
    res.status(400).send(falha.message);
  }
});

router.post('/admin/bonecas/:id/editar', upload.single('imagem'), csrf, async (req, res) => {
  try {
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(404);

    const anterior = await Loja.obter(id);
    if (!anterior) return res.sendStatus(404);
    const boneca = dados(req);
    const alteradas = await Loja.editar(id, boneca);
    if (!alteradas) return res.sendStatus(404);

    const mudouPreco = Number(anterior.preco) !== Number(boneca.preco);
    await registrarAuditoria(
      req.usuario.id,
      mudouPreco ? 'Preço alterado' : 'Boneca editada',
      'bonecas_np', id,
      mudouPreco
        ? `${boneca.nome}: ${moeda(anterior.preco)} → ${moeda(boneca.preco)}.`
        : `Boneca pronta atualizada: ${boneca.nome}.`
    );
    res.redirect('/admin/bonecas?msg=editada');
  } catch (falha) {
    res.status(400).send(falha.message);
  }
});


router.post('/admin/bonecas/:id/visibilidade', csrf, async (req, res) => {
  const json = req.accepts(['html', 'json']) === 'json';
  const falhar = (codigo, mensagem) => json ? res.status(codigo).json({ erro: mensagem }) : res.status(codigo).send(mensagem);
  try {
    const id = numero(req.params.id);
    const valor = req.body?.ativo;
    if (!id || !['true', 'false'].includes(valor)) return falhar(400, 'Visibilidade inválida.');
    const boneca = await Loja.definirVisibilidade(id, valor === 'true');
    if (!boneca) return falhar(404, 'Boneca não encontrada.');
    await registrarAuditoria(req.usuario.id, boneca.ativo ? 'Boneca exibida' : 'Boneca ocultada', 'bonecas_np', id,
      `${boneca.nome}: ${boneca.ativo ? 'exibida na loja' : 'ocultada da loja'}.`);
    res.set('Cache-Control', 'no-store');
    if (json) return res.json({ id: boneca.id, ativo: boneca.ativo });
    return res.redirect(303, '/admin/bonecas?msg=' + (boneca.ativo ? 'exibida' : 'ocultada'));
  } catch (falha) {
    console.error(falha);
    return falhar(500, 'Erro interno.');
  }
});

router.post('/admin/bonecas/:id/excluir', async (req, res) => {
  try {
    const id = numero(req.params.id);
    if (!id) return res.sendStatus(404);

    const anterior = await Loja.obter(id);
    if (!anterior) return res.sendStatus(404);
    const excluidas = await Loja.excluir(id);
    if (!excluidas) return res.sendStatus(404);

    await registrarAuditoria(
      req.usuario.id, 'Boneca excluída', 'bonecas_np', id,
      `Boneca pronta excluída: ${anterior.nome}.`
    );
    res.redirect('/admin/bonecas?msg=excluida');
  } catch (falha) {
    erro(res, falha);
  }
});

router.get('/admin/itens', armarioController.exibirArmario);

router.get('/admin/armario', (req, res) => res.redirect('/armario'));


router.get('/api/bonecas/:id', async (req, res) => {
  try {
    const id = numero(req.params.id);
    const boneca = id && await Loja.obter(id);
    if (!boneca || !boneca.ativo) return res.sendStatus(404);

    res.set('Cache-Control','no-store');
    res.json({
      id: boneca.id,
      nome: boneca.nome,
      preco: Number(boneca.preco),
      estoque: boneca.estoque,
      imagem: `/bonecas/${boneca.id}/imagem`
    });
  } catch (falha) {
    erro(res, falha);
  }
});

router.use((falha, req, res, next) => {
  if (falha instanceof multer.MulterError) {
    return res.status(400).send('Arquivo grande demais (limite 3 MB).');
  }
  if (falha.message === 'Envie PNG, JPG, JPEG, WEBP ou GIF.') {
    return res.status(400).send('Envie apenas PNG, JPG, JPEG, WEBP ou GIF (até 3 MB).');
  }


  console.error(falha);
  return next(falha);
});

export default router;
