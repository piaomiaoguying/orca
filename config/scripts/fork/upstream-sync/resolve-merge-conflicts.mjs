#!/usr/bin/env node
// Resolve the fork's recurring upstream-merge conflicts by rule. Anything without a rule stays
// conflicted so the sync run opens a draft PR instead of guessing.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const RULES = [
  {
    // Ratchet baselines only ever shrink, and upstream does the pruning.
    test: /^config\/[a-z0-9-]+-baseline\.txt$/,
    side: 'theirs',
    why: 'ratchet baseline may only shrink; upstream pruned it'
  },
  {
    // Fork identity: the "Orca Local" name, its own version, dev.orca.app.local and no
    // google-services.json. Taking upstream here would rename the app and ask FCM for a token.
    test: /^mobile\/app\.json$/,
    side: 'ours',
    why: 'fork keeps its own app identity, version and package id'
  },
  {
    test: /^mobile\/src\/home\/MobileHomeScreen\.tsx$/,
    side: 'ours',
    why: 'the fork removed the Home Usage tab'
  },
  {
    // Upstream replaced the tab icon set; the fork only deleted one row out of it.
    test: /^mobile\/src\/home\/tabs\/home-tab-icons\.tsx$/,
    side: 'theirs',
    why: 'upstream rewrote the tab icon set; re-delete the Usage row on top of it',
    post: dropUsageArtifacts
  },
  {
    // Upstream re-chained the WebSocket builder; the fork's keep-alive pings have to survive it.
    test: /^mobile\/plugins\/android-websocket-writes\.js$/,
    side: 'theirs',
    why: "upstream re-chained the WebSocket builder; re-add the fork's keep-alive pings",
    post: readdKeepAlivePings
  },
  {
    // Modify/delete: the fork deleted it and nothing imports it once the Usage tab is gone.
    test: /^mobile\/src\/home\/tabs\/mobile-home-usage-styles\.ts$/,
    action: 'delete',
    why: 'nothing imports the usage styles once the Usage tab is gone'
  }
]

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

function unmergedPaths() {
  return git('diff', '--name-only', '--diff-filter=U')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

/** Keep one side of every conflict block. The block between <<<<<<< and ======= is ours. */
function resolveSides(text, side) {
  const out = []
  const ours = []
  const theirs = []
  let mode = 'plain'
  for (const line of text.split('\n')) {
    if (line.startsWith('<<<<<<<')) {
      mode = 'ours'
      ours.length = 0
      theirs.length = 0
      continue
    }
    if (mode === 'ours' && line.startsWith('=======')) {
      mode = 'theirs'
      continue
    }
    if (mode === 'theirs' && line.startsWith('>>>>>>>')) {
      out.push(...(side === 'ours' ? ours : theirs))
      mode = 'plain'
      continue
    }
    if (mode === 'ours') {
      ours.push(line)
    } else if (mode === 'theirs') {
      theirs.push(line)
    } else {
      out.push(line)
    }
  }
  return out.join('\n')
}

/** Drop the Usage tab row and everything that only existed to draw it. */
function dropUsageArtifacts(text) {
  const withoutUsageRow = text.split('\n').filter((line) => !/^\s*usage:\s/.test(line))
  return dropUnusedImports(dropUnreferencedTopLevel(withoutUsageRow)).join('\n')
}

/**
 * Remove top-level declarations nothing references any more, repeatedly: losing the Usage row
 * orphans its icon, which orphans the gauge paths that icon drew with. Exported names stay, since
 * another file may read them.
 */
function dropUnreferencedTopLevel(lines) {
  let current = lines
  for (;;) {
    const next = dropOneUnreferencedDeclaration(current)
    if (next === current) {
      return current
    }
    current = next
  }
}

function dropOneUnreferencedDeclaration(lines) {
  for (let start = 0; start < lines.length; start += 1) {
    if (/^export\b/.test(lines[start])) {
      continue
    }
    const declared = lines[start].match(/^(const|function) (\w+)\b/)
    if (!declared) {
      continue
    }
    const [from, to] = statementRange(lines, start)
    const outside = [...lines.slice(0, from), ...lines.slice(to + 1)].join('\n')
    if (!new RegExp(`\\b${declared[2]}\\b`).test(outside)) {
      return [...lines.slice(0, from), ...lines.slice(to + 1)]
    }
  }
  return lines
}

/** The line range of one top-level statement. oxfmt keeps continuations indented. */
function statementRange(lines, start) {
  if (/^function\b/.test(lines[start])) {
    for (let i = start + 1; i < lines.length; i += 1) {
      if (lines[i] === '}') {
        return [start, i]
      }
    }
    return [start, lines.length - 1]
  }
  let end = start
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && !lines[i].startsWith('}')) {
      break
    }
    end = i
  }
  return [start, end]
}

/** Drop an import whose bindings nothing reads any more. */
function dropUnusedImports(lines) {
  return lines.filter((line, index) => {
    const imported = line.match(/^\s*import\s+(?:type\s+)?(?:\{([^}]*)\}|(\w+))\s+from\b/)
    if (!imported) {
      return true
    }
    const names = (imported[1] ?? imported[2])
      .split(',')
      .map((name) =>
        name
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)
          .pop()
      )
      .filter(Boolean)
    if (names.length === 0) {
      return true
    }
    const rest = lines
      .filter((_, other) => other !== index)
      .filter((other) => !/^\s*import\b/.test(other))
      .join('\n')
    return names.some((name) => new RegExp(`\\b${name}\\b`).test(rest))
  })
}

/** Upstream re-chained the builder; the fork's transport pings keep the relay path alive. */
function readdKeepAlivePings(text) {
  if (/\bpingInterval\b/.test(text)) {
    return text
  }
  return text.replace(
    /^([ \t]*)\.minWebSocketMessageToCompress\(Long\.MAX_VALUE\)$/m,
    (_match, indent) =>
      [
        `${indent}.minWebSocketMessageToCompress(Long.MAX_VALUE)`,
        `${indent}// Orca Local: transport-level WebSocket pings keep the proxy/relay path alive and detect`,
        `${indent}// half-open sockets while the app's JS timers are frozen in the background.`,
        `${indent}.pingInterval(20, java.util.concurrent.TimeUnit.SECONDS)`
      ].join('\n')
  )
}

function ruleFor(path) {
  return RULES.find((rule) => rule.test.test(path))
}

const resolved = []
const deleted = []
const unresolved = []

for (const path of unmergedPaths()) {
  const rule = ruleFor(path)
  if (!rule) {
    unresolved.push({ path, why: 'no rule covers this conflict' })
    continue
  }
  if (rule.action === 'delete') {
    git('rm', '--force', '--', path)
    deleted.push({ path, why: rule.why })
    continue
  }
  let next = resolveSides(readFileSync(path, 'utf8'), rule.side)
  if (rule.post) {
    next = rule.post(next)
  }
  if (/^<<<<<<<$|^=======$|^>>>>>>>$/m.test(next)) {
    unresolved.push({ path, why: `conflict markers survived the "${rule.side}" resolution` })
    continue
  }
  writeFileSync(path, next)
  git('add', '--', path)
  resolved.push({ path, side: rule.side, why: rule.why })
}

process.stdout.write(`${JSON.stringify({ resolved, deleted, unresolved }, null, 2)}\n`)

// A non-zero exit tells the workflow to stop before the checks and open a draft PR.
if (unresolved.length > 0) {
  process.exitCode = 1
}
