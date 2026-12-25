import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import { BACKEND_DIR } from './env'
import { expect } from './fixtures'
import { auth } from './v2-support'

/**
 * Amazon's limit on a listing's search terms, and a listing that is almost at it.
 *
 * The API gives `search_terms_space` only when Amazon's definition of the product type is stored,
 * and a fresh local stack has none. This stores one through the backend's own
 * `store_definition` (what `app.cli templates refresh` calls), with the one property these tests
 * need, taken from the backend's test fixture: nothing else about a listing is checked against it.
 * A definition already there stays the current one.
 *
 * Needs E2E_BACKEND_DIR (with its .venv) and ALEMBIC_DATABASE_URL, the migrator's address of the
 * database the API under test uses. Only ever a database on this machine.
 */

export type Space = { used_bytes: number; limit_bytes: number }

const PYTHON = BACKEND_DIR && path.join(BACKEND_DIR, '.venv/bin/python')
const DSN = process.env.ALEMBIC_DATABASE_URL ?? ''

const STORE = `
import asyncio, json, os
from sqlalchemy.ext.asyncio import create_async_engine
from app.adapters.amazon.definitions import canonical_digest
from app.db.ptd_loads import Actor, DefinitionRow, store_definition

with open("apps/api/tests/fixtures/amazon_ptd/KURTA.schema.json", encoding="utf-8") as f:
    full = json.load(f)
schema = {"type": "object", "$defs": full["$defs"], "properties": {"generic_keyword": full["properties"]["generic_keyword"]}}
row = DefinitionRow(
    marketplace_id="A21TJRUUN4KGV", product_type="KURTA", requirements="LISTING", locale="en_IN",
    product_type_version="E2E-SEARCH-TERMS", requirements_enforced="ENFORCED", display_name=None,
    property_groups={}, meta_schema_id=None, schema=schema, digest=canonical_digest(schema),
)

async def main():
    engine = create_async_engine(os.environ["ALEMBIC_DATABASE_URL"])
    try:
        await store_definition(engine, row, Actor("e2e@kuinn.test", "e2e search terms limit", "e2e-search-limit"))
    finally:
        await engine.dispose()

asyncio.run(main())
`

/** Store the limit; what is missing, in words for test.skip, when it can't be. */
export function storeSearchTermsLimit(): string | null {
  if (!PYTHON || !existsSync(PYTHON)) return 'E2E_BACKEND_DIR names no backend checkout with a .venv'
  if (!DSN) return 'ALEMBIC_DATABASE_URL is not set'
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(DSN).hostname)) return 'the database is not on this machine'
  execFileSync(PYTHON, ['-c', STORE], { cwd: BACKEND_DIR, stdio: 'pipe', timeout: 60_000, env: process.env })
  return null
}

export async function readSpace(request: APIRequestContext, token: string, id: string): Promise<Space | null> {
  const res = await request.get(`/api/v1/keywords/listings/${id}`, { headers: auth(token) })
  expect(res.status()).toBe(200)
  return ((await res.json()) as { search_terms_space?: Space | null }).search_terms_space ?? null
}

type Detail = { content: { content: Record<string, unknown> } }

/** Fill the listing's search terms, as a seller edit, until exactly `left` bytes are free. */
export async function fillSearchTerms(request: APIRequestContext, token: string, id: string, left: number) {
  const { limit_bytes: limit } = (await readSpace(request, token, id))!
  const res = await request.get(`/api/v1/listings/${id}`, { headers: auth(token) })
  const etag = res.headers()['etag']!
  const terms: string[] = []
  const words = ['festive wear for women', 'office wear set', 'ankle length pants', 'three quarter sleeves', 'round neck top', 'side pockets', 'machine washable', 'summer collection', 'gift for her', 'plus size outfit', 'casual day out', 'family function look']
  const size = () => Buffer.byteLength(terms.join(' '))
  for (let i = 0; size() < limit - left - 40; i++) terms.push(i < words.length ? words[i]! : `style number ${i}`)
  terms.push('soft'.padEnd(limit - left - size() - 1, 'y'))
  const saved = await request.patch(`/api/v1/listings/${id}/content`, {
    headers: { ...auth(token), 'If-Match': etag },
    data: { content: ((await res.json()) as Detail).content.content, keywords: { search_terms: terms, hidden_terms: [] } },
  })
  expect(saved.status(), await saved.text()).toBe(200)
  expect(await readSpace(request, token, id)).toEqual({ used_bytes: limit - left, limit_bytes: limit })
}
