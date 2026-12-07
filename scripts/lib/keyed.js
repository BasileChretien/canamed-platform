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
 *   plain object  -> itself
 *   array         -> a NEW object of its entries that are not null or
 *                    undefined, keyed by index string ("0", "3"); holes skipped
 *   anything else -> null (not a tree)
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
  return v !== null && typeof v === "object" ? v : null;
}

module.exports = { asKeyed };
