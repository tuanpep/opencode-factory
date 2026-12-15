#!/usr/bin/env node
import { readFileSync } from 'node:fs'

export function count(text) {
  const lines = text === '' ? 0 : text.split('\n').filter((line, index, all) => index < all.length - 1 || line !== '').length
  const words = text.split(/\s+/).filter(Boolean).length
  return { lines, words }
}

const file = process.argv[2]
if (file) {
  const { lines, words } = count(readFileSync(file, 'utf8'))
  console.log(`lines: ${lines}`)
  console.log(`words: ${words}`)
}
