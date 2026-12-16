import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("Drizzle schedules every SQL migration in increasing timestamp order", () => {
  const { entries } = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
  const files = readdirSync("drizzle").filter((file) => file.endsWith(".sql")).sort();
  assert.deepEqual(entries.map(({ tag }) => tag + ".sql"), files);
  for (const [i, entry] of entries.entries()) {
    assert.equal(entry.idx, i);
    if (i > 0) assert.ok(entry.when > entries[i - 1].when, entry.tag);
  }
});
