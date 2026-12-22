import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { labels, merge, prices } from './prices.ts'

test('a listing becomes prices under the names transcripts use', () => {
  let price = { input: 2, output: 10, cached: 0.2 }
  assertEquals(
    prices([
      { name: 'openai/gpt-5.1-codex', price },
      { name: 'anthropic/claude-opus-4.6', price },
      { name: 'anthropic/claude-opus-4.6:batch', price },
      { name: 'x-ai/grok-4.7', price },
      { name: 'x-ai/grok-4.7:batch', price },
      { name: 'google/gemini-3-pro', price },
      { name: 'openai/gpt-audio' },
    ]),
    {
      'claude-opus-4-6': { ...price, cache_write_1h: 4 },
      'gpt-5.1-codex': price,
      'grok-4.7': price,
    },
  )
})

test('a listing labels its models without their vendor, and Claude without "Claude"', () => {
  assertEquals(
    labels([
      { name: 'openai/gpt-6.2-sol', label: 'OpenAI: GPT-6.2 Sol' },
      {
        name: 'anthropic/claude-sonnet-5.5',
        label: 'Anthropic: Claude Sonnet 5.5',
      },
      { name: 'x-ai/grok-4.7', label: 'SpaceXSI: Grok 4.7' },
      { name: 'google/gemini-3-pro', label: 'Google: Gemini 3 Pro' },
      { name: 'openai/gpt-audio' },
    ]),
    {
      'claude-sonnet-5-5': 'Sonnet 5.5',
      'gpt-6.2-sol': 'GPT-6.2 Sol',
      'grok-4.7': 'Grok 4.7',
    },
  )
})

test('a listing merges over the table, keeping what it no longer lists', () => {
  let old = { input: 30, output: 60 }
  let held = {
    source: 'listing',
    day: '2026-11-19',
    prices: {
      'gpt-4': old,
      'gpt-5': { input: 2, output: 10, web_search: 0.01 },
    },
    labels: { 'gpt-4': 'GPT-4', 'gpt-5': 'GPT-5' },
  }
  let listed = [{
    name: 'openai/gpt-5',
    label: 'OpenAI: GPT-5 New',
    price: { input: 1, output: 8 },
  }]
  assertEquals(merge(held, listed, '2026-12-22'), {
    source: 'listing',
    day: '2026-12-22',
    prices: {
      'gpt-4': old,
      'gpt-5': { input: 1, output: 8, web_search: 0.01 },
    },
    labels: { 'gpt-4': 'GPT-4', 'gpt-5': 'GPT-5 New' },
  })
})
