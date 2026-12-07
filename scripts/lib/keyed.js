"use strict";
/* scripts/lib/keyed.js
 *
 * READ A DATABASE NODE AS THE KEYED MAP IT IS.
 *
 * The Realtime Database has no arrays, but a read does: `.val()` returns a
 * node whose keys are all small integers, the largest below twice their
 * number, as a JavaScript ARRAY, with holes where a key is missing
 * (@firebase/database, ChildrenNode.val). A JSON export, and so every nightly
 * snapshot, writes those holes as null. Keys such as a client id, a room id or
 * a session code are chosen by whoever writes them, so any keyed collection can
 * come back that way: a participant who joins as client id "3" makes `pool` an
 * array. Code that takes only plain objects for nodes then finds nobody there.
 *
 * asKeyed() is the one reading of that shape, shared by every script that
 * walks such a node (lib/erasure.js, lib/suppression.js, lib/session-trees.js,
 * lib/restore-consent.js, …):
 *   plain object  -> itself; or, if an entry is null or undefined, a NEW
 *                    object without those entries
 *   array         -> a NEW object of its entries that are not null or
 *                    undefined, keyed by index string ("0", "3"); holes skipped
 *   anything else -> null (not a tree)
 * A null entry is absent in either form: the database stores no nulls (a null
 * write is a delete), so `{3: null}` in a JSON file and a null slot in an
 * array say the same thing, and neither is a participant.
 * THE INDEX STRING IS THE DATABASE KEY. val() makes an array only when every
 * key matches /^(0|[1-9]\d*)$/ (ChildrenNode.INTEGER_REGEXP_: no leading zero,
 * no sign), so String(i) is exactly the key the database holds; a node with a
 * key such as "01" or "-1" comes back as a plain object, keys untouched. A
 * path built from the result therefore never names a different node than the
 * one read (pinned by tests/erasure-array-nodes.test.js).
 * Look keys up in the result with hasOwnProperty, never on the array itself:
 * "length" is an own property of every array, and a lookup through the
 * prototype chain finds "toString" in every object.
 */

function asKeyed(v) {
  if (Array.isArray(v)) {
    const out = {};
    v.forEach((child, i) => { if (child !== null && child !== undefined) out[String(i)] = child; });
    return out;
  }
  if (v === null || typeof v !== "object") return null;
  const keys = Object.keys(v);
  if (keys.every((k) => v[k] !== null && v[k] !== undefined)) return v;
  const out = {};
  for (const k of keys) if (v[k] !== null && v[k] !== undefined) out[k] = v[k];
  return out;
}

module.exports = { asKeyed };
