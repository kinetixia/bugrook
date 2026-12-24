#!/usr/bin/env node
import { main } from './main.mjs'
main(process.argv.slice(2)).then(c => { process.exitCode = c }, e => { console.error(process.env.SENTINEL_DEBUG ? e : e.message); process.exitCode = 1 })
