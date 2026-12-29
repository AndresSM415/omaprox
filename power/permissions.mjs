// What the token may do, as Proxmox answers it.
import { apiBase } from "../core/address.mjs";

// What the token may do, at every path where it may do anything, or on one
// guest or node alone when its path is given. Any token may ask about itself;
// nothing beyond authentication is needed.
/** @param {string} host @param {string} [path] @returns {string} */
export function permissionsUrl(host, path) {
  return apiBase(host) + "/access/permissions"
    + (path === undefined ? "" : "?path=" + encodeURIComponent(path));
}

// Where Proxmox keeps the permissions of one guest, and of one node.
/** @param {number|string} vmid @returns {string} */
export function guestPath(vmid) { return "/vms/" + vmid; }

/** @param {string} node @returns {string} */
export function nodePath(node) { return "/nodes/" + node; }

// Whether the token holds `priv` on one guest, read from GET
// /access/permissions: a map of path to { privilege: propagate }, the token's
// effective permissions at every path where it has any.
//
// An entry for the guest's own path is the answer as it stands. Proxmox has
// already folded in inheritance and any NoAccess there, so an empty entry
// means none at all. Without one, the guest has whatever propagates down from
// `/`, `/vms` or its pool.
//
// That last step is a guess in one case: Proxmox leaves out every path where
// the token has nothing, so a guest closed off with NoAccess looks like one
// that inherits. This is for the list, where asking about each guest would be
// a request apiece; holdsAt() reads the exact answer, and is asked before
// anything is sent.
/** @param {Record<string, Record<string, unknown>>|null} perms @param {number|string} vmid @param {string} pool @param {string} priv @returns {boolean} */
export function hasPrivilege(perms, vmid, pool, priv) {
  if (!perms || typeof perms !== "object") return false;
  var own = perms["/vms/" + vmid];
  if (own && typeof own === "object")
    return Object.prototype.hasOwnProperty.call(own, priv);
  var inherited = ["/", "/vms"];
  if (pool) inherited.push("/pool/" + pool);
  for (var i = 0; i < inherited.length; i++) {
    var entry = perms[inherited[i]];
    if (!entry || typeof entry !== "object") continue;
    var propagates = entry[priv];
    if (propagates === 1 || propagates === true || propagates === "1") return true;
  }
  return false;
}

// The same question put to Proxmox about one guest or node (permissionsUrl
// with a path). It works out inheritance, pools, NoAccess and the token's own
// separation, and answers { path: { privilege: propagate } }: listed at all
// means held, whatever the propagate flag says.
/** @param {any} data @param {string} path @param {string} priv @returns {boolean} */
export function holdsAt(data, path, priv) {
  if (!data || typeof data !== "object" || !Object.prototype.hasOwnProperty.call(data, path)) return false;
  var held = data[path];
  return !!held && typeof held === "object" && Object.prototype.hasOwnProperty.call(held, priv);
}
