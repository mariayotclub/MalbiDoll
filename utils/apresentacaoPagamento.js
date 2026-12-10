const rotulos = new Map([
  ['Pagamento de teste confirmado pela Stripe', 'Pagamento confirmado pela Stripe'],
  ['Reembolso de teste confirmado pela Stripe', 'Reembolso confirmado pela Stripe'],
  ['Pagamento simulado: nenhum valor foi cobrado', 'Registro interno de pagamento'],
  ['Reembolso simulado: nenhum valor foi estornado', 'Registro interno de reembolso'],
  ['O reembolso de teste foi concluído pela Stripe. Nenhum valor real foi estornado.', 'O reembolso foi confirmado pela Stripe.'],
  ['Sua solicitação foi aprovada. O reembolso simulado foi concluído. Nenhum valor real foi estornado.', 'Sua solicitação foi aprovada e encerrada.']
]);

export const apresentarTextoPagamento = texto => rotulos.get(texto) ?? texto;
