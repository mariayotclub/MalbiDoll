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
    if (req.path === '/webhooks/mercadopago') return next();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return next();
    }

    // O upload de foto é processado pelo Multer na rota /perfil/foto.
    // Após o Multer preencher req.body, a mesma função csrf é executada novamente.
    if (req.is('multipart/form-data') && !req.body?._csrf && !req.get('x-csrf-token')) {
        if (req.path === '/perfil/foto' ||
            /^\/bonecas\/\d+\/avaliacoes$/.test(req.path) ||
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
