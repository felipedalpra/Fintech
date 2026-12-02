export const PAYMENT_METHODS = [
  { v:'pix', l:'PIX' },
  { v:'cartao', l:'Cartão' },
  { v:'cartao_link', l:'Link de cartão' },
  { v:'dinheiro', l:'Dinheiro' },
  { v:'boleto', l:'Boleto' },
  { v:'transferencia', l:'Transferência' },
]

export const PAYMENT_METHOD_LABELS = Object.fromEntries(PAYMENT_METHODS.map(item => [item.v, item.l]))
