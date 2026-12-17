-- Mantém a constraint da Agenda alinhada às cidades oferecidas no formulário.
-- A migration inicial aceitava apenas Goiânia e Brasília; a interface já oferece
-- também Porto Alegre, São Paulo, Rio de Janeiro e Belo Horizonte.

begin;

alter table public.surgeries
  drop constraint if exists surgeries_city_check;
alter table public.surgeries
  add constraint surgeries_city_check
  check (city is null or city in (
    'goiania',
    'brasilia',
    'porto_alegre',
    'sao_paulo',
    'rio_de_janeiro',
    'belo_horizonte'
  ));

alter table public.consultations
  drop constraint if exists consultations_city_check;
alter table public.consultations
  add constraint consultations_city_check
  check (city is null or city in (
    'goiania',
    'brasilia',
    'porto_alegre',
    'sao_paulo',
    'rio_de_janeiro',
    'belo_horizonte'
  ));

comment on column public.surgeries.city is 'Cidade estruturada da Agenda interna.';
comment on column public.consultations.city is 'Cidade estruturada da Agenda interna.';

commit;
