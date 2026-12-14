// QA: Guard-Test gegen instabile created_at-Sortierung auf convoy_events in PGlite-Tests (Kriterium 2)
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const SELF_FILE = 'ordering-guard.test.ts';

/**
 * Extrahiert alle String- und Template-Literale aus TypeScript-Quelltext
 * (ignoriert Kommentare, damit Hinweise wie "// Ohne Sortierung nach created_at"
 * keinen Fehlalarm ausloesen).
 */
function extractStringLiterals(source: string): string[] {
  const literals: string[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    // Zeilenkommentar
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    // Blockkommentar
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    // String- oder Template-Literal
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      let buf = '';
      i++;
      while (i < source.length) {
        if (source[i] === '\\' && i + 1 < source.length) {
          buf += source[i] + source[i + 1];
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        buf += source[i];
        i++;
      }
      literals.push(buf);
      continue;
    }
    i++;
  }
  return literals;
}

const CONVOY_EVENTS_ORDER_BY_CREATED_AT =
  /\b(?:from|join)\s+(?:public\.)?convoy_events\b[\s\S]*?\border\s+by\b[\s\S]*?\b(?:\w+\.)?created_at\b/i;

function findConvoyEventsCreatedAtSorts(source: string): string[] {
  return extractStringLiterals(source).filter((lit) => CONVOY_EVENTS_ORDER_BY_CREATED_AT.test(lit));
}

describe('Guard: kein created_at-Ordering auf convoy_events in supabase/tests', () => {
  test('keine *.test.ts (oder Hilfsdatei) sortiert convoy_events nach created_at', () => {
    const files = readdirSync(TESTS_DIR)
      .filter((name) => name.endsWith('.ts') && name !== SELF_FILE)
      .sort();

    assert.ok(files.includes('permissions.test.ts'), 'permissions.test.ts erwartet');
    assert.ok(files.includes('trips.test.ts'), 'trips.test.ts erwartet');

    const violations: { file: string; query: string }[] = [];
    for (const file of files) {
      const content = readFileSync(join(TESTS_DIR, file), 'utf8');
      for (const query of findConvoyEventsCreatedAtSorts(content)) {
        violations.push({ file, query });
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Unerlaubte Sortierung von convoy_events nach created_at gefunden: ${JSON.stringify(violations, null, 2)}`,
    );
  });

  test('Guard erkennt typische created_at-Sortierungen und ignoriert Kommentare sowie unsortierte Abfragen', () => {
    const shouldFlag = [
      "`select created_by, payload from convoy_events where convoy_id = $1 order by created_at, id`",
      "`select payload from public.convoy_events where convoy_id = $1 and type = 'status' order by created_at desc limit 1`",
      "`SELECT id\n FROM convoy_events e\n WHERE e.convoy_id = $1\n ORDER BY e.created_at ASC, e.id`",
    ];
    for (const sample of shouldFlag) {
      assert.equal(findConvoyEventsCreatedAtSorts(sample).length, 1, `Muster sollte erkannt werden: ${sample}`);
    }

    const shouldAllow = [
      "// Ohne Sortierung: from convoy_events order by created_at, id",
      "/* from convoy_events order by created_at desc */",
      "`select id, created_by, payload from convoy_events where convoy_id = $1 and type = 'permission_changed'`",
      "`select label from waypoints where convoy_id = $1 order by sequence`",
    ];
    for (const sample of shouldAllow) {
      assert.equal(findConvoyEventsCreatedAtSorts(sample).length, 0, `Muster sollte erlaubt sein: ${sample}`);
    }
  });
});
