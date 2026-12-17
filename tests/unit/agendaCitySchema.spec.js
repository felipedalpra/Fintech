import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { CITY_OPTIONS } from '../../src/lib/clinicalCalendar.js'

const migration = fs.readFileSync(path.join(process.cwd(), 'supabase/agenda_city_options.sql'), 'utf8')

test('constraint da Agenda aceita todas as cidades oferecidas no formulário', () => {
  const allowedValues = new Set([...migration.matchAll(/'([a-z_]+)'/g)].map(match => match[1]))
  expect(CITY_OPTIONS.map(item => item.value).every(value => allowedValues.has(value))).toBe(true)
  expect(migration).toContain('consultations_city_check')
  expect(migration).toContain('surgeries_city_check')
})
