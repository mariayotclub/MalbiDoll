export function normalizarNome(valor) {
  if (typeof valor !== 'string') return '';
  const nome = valor.normalize('NFC').trim().replace(/\s+/gu, ' ');
  return nome.length >= 3 && nome.length <= 100 && nome.includes(' ') && /^[\p{L}\p{M}]+(?:[ '\-’][\p{L}\p{M}]+)+$/u.test(nome) ? nome : '';
}

export function cpfValido(valor) {
  if (typeof valor !== 'string' || !/^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(valor.trim())) return false;
  const cpf = valor.replace(/\D/g, '');
  if (/^(\d)\1{10}$/.test(cpf)) return false;
  for (const tamanho of [9, 10]) {
    const soma = [...cpf.slice(0, tamanho)].reduce((total, digito, i) => total + Number(digito) * (tamanho + 1 - i), 0);
    const resto = soma % 11;
    if (Number(cpf[tamanho]) !== (resto < 2 ? 0 : 11 - resto)) return false;
  }
  return true;
}

export function senhaValida(valor) {
  return typeof valor === 'string' && valor.length >= 8 && valor.length <= 128;
}

export function limitarTentativas(acao, limite, janela = 15 * 60 * 1000, porConta = false) {
  const registros = new Map();
  return (req, res, next) => {
    const agora = Date.now();
    for (const [chave, registro] of registros) if (registro.expira <= agora) registros.delete(chave);
    const conta = req.usuario?.id || (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 255) : '');
    const chaves = [`${acao}:ip:${req.ip}`];
    if (porConta && conta) chaves.push(`${acao}:conta:${conta}`);
    if (chaves.some(chave => (registros.get(chave)?.total || 0) >= limite) || registros.size + chaves.filter(chave => !registros.has(chave)).length > 20000) {
      res.set('Retry-After', String(Math.ceil(janela / 1000)));
      return res.status(429).send('Muitas tentativas. Tente novamente mais tarde.');
    }
    for (const chave of chaves) {
      const registro = registros.get(chave) || { total: 0, expira: agora + janela };
      registro.total++;
      registros.set(chave, registro);
    }
    next();
  };
}
