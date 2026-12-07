import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parse } from 'yaml'

const ISSUE_TEMPLATE_DIR = '.github/ISSUE_TEMPLATE'
const FORM_TYPES = new Set(['markdown', 'textarea', 'input', 'dropdown', 'checkboxes'])

type IssueForm = {
  name?: string
  description?: string
  labels?: string[]
  body?: { id?: string; type?: string }[]
}

it('publishes a valid glama.json matching the official schema', () => {
  const glama = JSON.parse(readFileSync('glama.json', 'utf8')) as Record<string, unknown>
  expect(Object.keys(glama).sort()).toEqual(['$schema', 'maintainers'])
  expect(glama.$schema).toBe('https://glama.ai/mcp/schemas/server.json')
  expect(Array.isArray(glama.maintainers)).toBe(true)
  const maintainers = glama.maintainers as string[]
  expect(maintainers).toContain('jma49')
  expect(new Set(maintainers).size).toBe(maintainers.length)
  for (const user of maintainers) {
    expect(typeof user).toBe('string')
    expect(user.trim().length).toBeGreaterThan(0)
  }
})

it('provides valid GitHub issue forms and a pull request template', () => {
  expect(existsSync('.github/PULL_REQUEST_TEMPLATE.md')).toBe(true)
  expect(readFileSync('.github/PULL_REQUEST_TEMPLATE.md', 'utf8').trim().length).toBeGreaterThan(0)

  const config = parse(readFileSync(join(ISSUE_TEMPLATE_DIR, 'config.yml'), 'utf8')) as {
    blank_issues_enabled?: boolean
    contact_links?: { name?: string; url?: string; about?: string }[]
  }
  expect(typeof config.blank_issues_enabled).toBe('boolean')
  expect(config.contact_links?.length).toBeGreaterThan(0)
  for (const link of config.contact_links ?? []) {
    expect(link.name?.trim().length).toBeGreaterThan(0)
    expect(link.url).toMatch(/^https:\/\//)
    expect(link.about?.trim().length).toBeGreaterThan(0)
  }

  const formFiles = readdirSync(ISSUE_TEMPLATE_DIR)
    .filter((file) => file.endsWith('.yml') && file !== 'config.yml')
    .sort()
  expect(formFiles).toEqual([
    'bug_report.yml',
    'feature_request.yml',
    'plugin_theme_idea.yml',
    'plugin_theme_submission.yml',
  ])

  for (const file of formFiles) {
    const form = parse(readFileSync(join(ISSUE_TEMPLATE_DIR, file), 'utf8')) as IssueForm
    expect(form.name?.trim().length).toBeGreaterThan(0)
    expect(form.description?.trim().length).toBeGreaterThan(0)
    const items = form.body ?? []
    expect(items.length).toBeGreaterThan(0)
    for (const item of items) {
      expect(FORM_TYPES.has(item.type ?? '')).toBe(true)
    }
    const fieldIds = items
      .filter((item) => item.type !== 'markdown')
      .map((item) => item.id?.trim() ?? '')
    expect(fieldIds.length).toBeGreaterThan(0)
    expect(fieldIds.every((id) => id.length > 0)).toBe(true)
    expect(new Set(fieldIds).size).toBe(fieldIds.length)
  }
})
