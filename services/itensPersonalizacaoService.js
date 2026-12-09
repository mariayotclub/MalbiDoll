import pool from "../config/database.js";
import { normalizarPaletas, coresIniciais, coresParaPedido, validarSelecao } from "../public/scripts/paletasItem.js";
export async function buscarItens(ids, cores = {}, c=pool) {
  const resultado = await c.query(
    `SELECT i.id, i.nome, i.preco, i.miniatura, i.descricao, c.nome AS categoria, s.nome AS subcategoria,
      CASE WHEN c.nome = 'Corpo' THEN COALESCE(c.cores_compartilhadas, '[]'::jsonb) ELSE i.cores END AS cores
      FROM itens i JOIN subcategoria s ON s.id = i.subcategoria_id
      JOIN categoria c ON c.id = s.categoria_id WHERE i.id = ANY($1::int[]) ORDER BY i.id`,
    [ids]
  );
  return resultado.rows.map(item => ({
    id: item.id,
    tipo: 'personalizada', categoria: item.categoria, subcategoria: item.subcategoria, descricao: item.descricao,
    nome: item.nome,
    preco: Number(item.preco),
    imagem: item.miniatura || null,
    quantidade: 1,
    cores: Object.hasOwn(cores, item.id)
      ? coresParaPedido(validarSelecao(normalizarPaletas(item.cores || []), cores[item.id]))
      : coresParaPedido(coresIniciais(normalizarPaletas(item.cores || [])))
  }));
}

