import { supabase } from './supabase.js'

// A tabela é só leitura para o navegador: preço, situação e regra de acesso são
// gravados pelo servidor (supabase/billing_card_trial.sql).
export async function ensureBillingAccount() {
  const { data, error } = await supabase.rpc('ensure_billing_account')
  if (error) throw error
  return Array.isArray(data) ? data[0] : data
}

export async function fetchBillingAccess() {
  const { data, error } = await supabase.rpc('billing_access')
  if (error) throw error
  // Resposta vazia ou inválida não pode substituir a situação que já está na tela.
  if (!data?.state) throw new Error('Não foi possível consultar a assinatura.')
  return data
}
