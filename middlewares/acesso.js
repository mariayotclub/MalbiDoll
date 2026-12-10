import { seguroRetorno } from "../utils/retornoLogin.js";

export function exigirLogin(req, res, next) {
    if (!req.session.usuarioId) {
        const retorno = ['GET', 'HEAD'].includes(req.method)
            ? seguroRetorno(req.originalUrl)
            : '/perfil';
        return res.redirect(303, '/login?retorno=' + encodeURIComponent(retorno));
    }

    next();
}

export function exigirAdmin(req, res, next) {
    if (!req.usuario || req.usuario.tipo !== 'admin') {
        return res.sendStatus(403);
    }

    next();
}

export function csrf(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return next();
    }


    if (req.is('multipart/form-data') && !req.body?._csrf && !req.get('x-csrf-token')) {
        if (req.path === '/perfil/foto' ||
            /^\/pedidos\/[^/]+\/avaliar$/.test(req.path) ||
            /^\/avaliacoes\/\d+\/editar$/.test(req.path) ||
            /^\/admin\/bonecas(?:\/\d+\/editar)?$/.test(req.path) ||
            /^\/armario\/item(?:\/editar\/\d+)?$/.test(req.path)) {
            return next();
        }

        return res.status(403).send('Formulário não autorizado.');
    }

    const recebido = req.body?._csrf || req.get('x-csrf-token');
    const esperado = req.session?.csrfToken;

    if (!recebido || !esperado || recebido !== esperado) {
        return res.status(403).send('Formulário expirado. Recarregue a página.');
    }

    next();
}
