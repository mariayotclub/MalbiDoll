// Destinos de navegação são páginas GET, nunca ações de preparação do checkout.
export function seguroRetorno(valor, fallback = '/perfil') {
    if (typeof valor !== 'string' || !valor.startsWith('/') ||
        valor.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(valor)) return fallback;
    try {
        const url = new URL(valor, 'https://malbidoll.invalid');
        if (url.origin !== 'https://malbidoll.invalid' || url.pathname.startsWith('//')) return fallback;
        const caminho = decodeURIComponent(url.pathname).toLowerCase().replace(/\/+$/, '');
        if (caminho === '/checkout/preparar') return '/personalizar';
        if (caminho === '/checkout/preparar-carrinho') return '/bonecas';
        return url.pathname + url.search;
    } catch {
        return fallback;
    }
}

export function destinoLogin(req, fallback = '/perfil') {
    const retorno = seguroRetorno(req.body?.retorno ?? req.query?.retorno, fallback);
    return retorno;
}

export function dadosCheckout(sessao) {
    if (Array.isArray(sessao.checkoutCarrinho) && sessao.checkoutCarrinho.length) {
        return { checkoutCarrinho: sessao.checkoutCarrinho };
    }
    if (Array.isArray(sessao.checkoutItens) && sessao.checkoutItens.length) {
        return { checkoutItens: sessao.checkoutItens, checkoutCores: sessao.checkoutCores || {} };
    }
    return {};
}

// Preserva somente a seleção validada de checkout, não o ID antigo, CSRF ou outros dados.
export function iniciarSessaoAutenticada(req, res, next, usuario, destino) {
    const checkout = dadosCheckout(req.session);
    req.session.regenerate(erro => {
        if (erro) return next(erro);
        req.session.usuarioId = usuario.id;
        Object.assign(req.session, checkout);
        req.session.save(erro => {
            if (erro) return next(erro);
            res.redirect(303, destino);
        });
    });
}

export function responderCheckoutPreparado(req, res, next) {
    const destino = req.session.usuarioId ? '/checkout' : '/login?retorno=%2Fcheckout';
    req.session.save(erro => {
        if (erro) return next(erro);
        res.json({ destino });
    });
}
