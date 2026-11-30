-- Sinal recebido antes da cirurgia.
-- O valor bruto da cirurgia permanece em total_value; o sinal é um recebimento
-- antecipado separado e o saldo é derivado no razão financeiro.
alter table public.surgeries
  add column if not exists signal_amount numeric(12,2) not null default 0
    check (signal_amount >= 0),
  add column if not exists signal_date date,
  add column if not exists signal_payment_method text;

comment on column public.surgeries.signal_amount is
  'Valor do sinal de honorários médicos recebido antecipadamente; abatido do saldo, sem alterar o valor bruto contratado.';
comment on column public.surgeries.signal_date is
  'Data real em que o sinal foi recebido e entrou no caixa.';
comment on column public.surgeries.signal_payment_method is
  'Forma de pagamento usada no sinal.';
