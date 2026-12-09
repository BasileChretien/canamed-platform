/* scripts/lib/locked-mapping.js
 *
 * The value scripts/ops/lock-unbound-client-ids.js writes into
 * `clientMapping/<cid>` to lock a client id that no account was ever bound to.
 *
 * WHY A VALUE NO UID CAN EQUAL. Every rule that grants something to "the
 * owner of a client id" compares `clientMapping/<cid>` with `auth.uid`. A
 * Firebase Auth uid is a non-empty string of AT MOST 128 characters (anonymous
 * and Google uids are 28; a custom-token uid may be any string up to 128).
 * This value is longer than 128 characters, so no uid can ever equal it: the
 * owner branches stay false for everyone, while the mapping EXISTS, so the
 * write-once `!data.exists()` on clientMapping refuses every later claim.
 * No client can write it either: the mapping's .validate requires the value
 * to equal the writer's own uid.
 *
 * The node scripts that read clientMapping treat it as "bound to nobody"
 * (erasure.js resolveIdentity, research-inclusion.js boundUid): a locked id is
 * nobody's, and two locked ids are not one person.
 */

"use strict";

const LOCKED_CLIENT_MAPPING =
  "locked:unbound-client-id:no-account-may-claim-this:" + "x".repeat(100);

function isLockedMapping(v) {
  return v === LOCKED_CLIENT_MAPPING;
}

module.exports = { LOCKED_CLIENT_MAPPING, isLockedMapping };
