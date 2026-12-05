import db from './database.js';
import { unirPaletasCorpos, validarPaletaSvg } from '../utils/paletaCorpos.js';

let cliente;
try {
  cliente = await db.connect();
  await cliente.query('BEGIN');
  await cliente.query('ALTER TABLE categoria ADD COLUMN IF NOT EXISTS cores_compartilhadas JSONB');
  const { rows: [categoria] } = await cliente.query(
    "SELECT id, cores_compartilhadas FROM categoria WHERE nome = 'Corpo' FOR UPDATE"
  );
  if (!categoria) throw new Error('Categoria Corpo não encontrada. Execute o seed antes desta migração.');
  const { rows: corpos } = await cliente.query(`
    SELECT i.id, i.nome, i.imagem, i.cores FROM itens i
    JOIN subcategoria s ON s.id = i.subcategoria_id
    WHERE s.categoria_id = $1 ORDER BY i.id`, [categoria.id]);
  const paleta = categoria.cores_compartilhadas === null
    ? unirPaletasCorpos(corpos)
    : categoria.cores_compartilhadas;
  for (const corpo of corpos) validarPaletaSvg(paleta, corpo.imagem, corpo.nome);
  await cliente.query('UPDATE categoria SET cores_compartilhadas = $1 WHERE id = $2',
    [JSON.stringify(paleta), categoria.id]);
  await cliente.query('COMMIT');
  console.log(`Paleta compartilhada disponível para ${corpos.length} corpos (${paleta.length} categorias de cor).`);
} catch (erro) {
  if (cliente) await cliente.query('ROLLBACK');
  console.error('Migração não concluída:', erro.message);
  process.exitCode = 1;
} finally {
  cliente?.release();
  await db.end();
}
