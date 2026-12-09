const campos = new Set(['cor_pele','cor_cabelo','cor_olhos','genero','tipo','tamanho','extra']);
export function validarOpcao(body) {
  const campo = body?.campo;
  if (!campos.has(campo) || typeof body?.valor !== 'string') throw new Error('Categoria ou característica inválida.');
  let valor = body.valor.trim().replace(/\s+/g,' ');
  if (!valor || valor.length > 80) throw new Error('Informe uma característica de até 80 caracteres.');
  if (campo === 'tamanho') {
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(valor) || Number(valor.replace(',','.')) <= 0 || Number(valor.replace(',','.')) > 9999.99) throw new Error('Informe um tamanho válido em centímetros.');
    valor = String(Number(valor.replace(',','.')));
  }
  return {campo,valor};
}
// Inclui registros legados e todas as características categorizadas, não apenas a primeira.
const usadas = `SELECT v.campo,v.valor FROM bonecas_np b CROSS JOIN LATERAL (VALUES
 ('cor_pele',b.cor_pele::text),('cor_cabelo',b.cor_cabelo::text),('cor_olhos',b.cor_olhos::text),
 ('genero',b.genero::text),('tipo',b.tipo::text),('tamanho',b.tamanho::text)) v(campo,valor) WHERE v.valor IS NOT NULL AND btrim(v.valor)<>''
 UNION ALL SELECT 'extra',unnest(caracteristicas_extras) FROM bonecas_np
 UNION ALL SELECT j.key,v.valor FROM bonecas_np b CROSS JOIN LATERAL jsonb_each(COALESCE(b.caracteristicas_categorizadas,'{}'::jsonb)) j CROSS JOIN LATERAL jsonb_array_elements_text(j.value) v(valor)`;
// Tamanho legado pode estar formatado como 25.00 e a opção nova como 25.
const chave = (campo,valor) => `CASE WHEN ${campo}='tamanho' AND ${valor} ~ '^[0-9]+([.][0-9]+)?$' THEN trim_scale(${valor}::numeric)::text ELSE normalizar_caracteristica_boneca(${valor}) END`;
export async function listarOpcoes(db) {
  return (await db.query(`WITH opcoes AS (SELECT campo,valor,0 AS prioridade FROM boneca_caracteristicas UNION ALL SELECT campo,valor,1 FROM (${usadas}) u), unicas AS (SELECT DISTINCT ON (campo,${chave('campo','valor')}) campo,valor FROM opcoes WHERE valor IS NOT NULL AND btrim(valor)<>'' ORDER BY campo,${chave('campo','valor')},prioridade,valor) SELECT campo,CASE WHEN campo='tamanho' THEN ${chave('campo','valor')} ELSE valor END AS valor FROM unicas ORDER BY campo,valor`)).rows;
}
export async function criarOpcao(db, {campo,valor}) {
  // A mesma chave normalizada é utilizada pelo gatilho já existente.
  const {rows} = await db.query('SELECT reutilizar_caracteristica_boneca($1,$2) AS valor',[campo,valor]);
  return {campo,valor:campo==='tamanho'?valor:rows[0].valor};
}
// Remoção global: limpa as representações categorizadas e legadas antes de
// excluir a opção do catálogo, para que os gatilhos não a recriem.
export async function excluirOpcao(db, {campo,valor}) {
  if (!campos.has(campo)) throw new Error('Categoria inválida.');
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query('LOCK TABLE bonecas_np IN SHARE ROW EXCLUSIVE MODE');
    const params=[campo,valor];
    const alvo=chave('$1::text','$2::text');
    const corresponde=v=>`${chave('$1::text',v)}=${alvo}`;
    await c.query(`UPDATE bonecas_np b
      SET caracteristicas_categorizadas = jsonb_set(b.caracteristicas_categorizadas, ARRAY[$1::text],
        COALESCE((SELECT jsonb_agg(e.valor ORDER BY e.ordem)
          FROM jsonb_array_elements_text(b.caracteristicas_categorizadas->($1::text)) WITH ORDINALITY e(valor,ordem)
          WHERE NOT (${corresponde('e.valor')})), '[]'::jsonb), false)
      WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(b.caracteristicas_categorizadas->($1::text)) e(valor)
        WHERE ${corresponde('e.valor')})`,params);
    if(campo==='extra') {
      await c.query(`UPDATE bonecas_np b SET caracteristicas_extras=ARRAY(
        SELECT e.valor FROM unnest(b.caracteristicas_extras) WITH ORDINALITY e(valor,ordem)
        WHERE NOT (${corresponde('e.valor')}) ORDER BY e.ordem)
        WHERE EXISTS (SELECT 1 FROM unnest(b.caracteristicas_extras) e(valor) WHERE ${corresponde('e.valor')})`,params);
    } else {
      // campo vem de uma lista fechada; o valor continua parametrizado.
      const restante=`b.caracteristicas_categorizadas->($1::text)->>0`;
      await c.query(`UPDATE bonecas_np b SET ${campo}=${campo==='tamanho'?`(${restante})::numeric`:restante}
        WHERE ${corresponde(`b.${campo}::text`)}`,params);
    }
    await c.query(`DELETE FROM boneca_caracteristicas WHERE campo=$1 AND ${chave('campo','valor')}=${alvo}`,params);
    await c.query('COMMIT');return true;
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

// Uma aba antiga não pode recriar implicitamente uma opção apagada por outro
// administrador. O bloqueio é compartilhado com a exclusão global.
export async function salvarBonecaComCatalogo(db, boneca, salvar) {
  const c=await db.connect();
  try {
    await c.query('BEGIN');
    await c.query('LOCK TABLE bonecas_np IN SHARE ROW EXCLUSIVE MODE');
    const opcoes=[];
    for(const campo of campos){
      const valores=boneca.caracteristicas_categorizadas?.[campo] ?? (campo==='extra' ? boneca.caracteristicas_extras ?? [] : [boneca[campo]]);
      for(const valor of valores) if(valor!=null && String(valor).trim()) opcoes.push({campo,valor:String(valor)});
    }
    const {rows}=await c.query(`SELECT o.campo,o.valor FROM jsonb_to_recordset($1::jsonb) o(campo text,valor text)
      WHERE NOT EXISTS (SELECT 1 FROM boneca_caracteristicas c WHERE c.campo=o.campo AND ${chave('c.campo','c.valor')}=${chave('o.campo','o.valor')}) LIMIT 1`,[JSON.stringify(opcoes)]);
    if(rows.length) throw new Error('A característica “'+rows[0].valor+'” não está mais cadastrada. Recarregue a página antes de salvar a boneca.');
    const resultado=await salvar(c);
    await c.query('COMMIT');return resultado;
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
