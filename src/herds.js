// Persistent herd membership, remembered client-side (no server DB in the MVP).
// A "herd" is a stable group identity for ambient presence — it does not expire
// like a room code. Live sessions still use server-minted HMAC room codes; the
// herd key only groups presence and seeds invite links. Opening a herd invite
// (?herd=<key>&h=<name>) adds the opener to that herd here.
const STORAGE_KEY = "herd.herds";

export function getHerds() {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(list) ? list.filter((h) => h && h.key) : [];
  } catch {
    return [];
  }
}

function save(list) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

// Add a herd if not already present (idempotent). Returns the updated list.
export function addHerd({ key, name }) {
  const list = getHerds();
  if (!list.find((h) => h.key === key)) {
    list.push({ key, name: name || "Shared herd" });
    save(list);
  }
  return list;
}

export function removeHerd(key) {
  const list = getHerds().filter((h) => h.key !== key);
  save(list);
  return list;
}

// Unambiguous alphabet (no 0/O, 1/l/I) so keys are safe to read/share.
const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

export function newHerdKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let slug = "";
  for (let i = 0; i < 10; i++) slug += ALPHABET[bytes[i] % ALPHABET.length];
  return `h-${slug}`;
}

// Shareable invite link for a herd — carries both the key and a human name so
// the recipient's lobby shows something legible before anyone's around.
export function herdInviteUrl(herd) {
  return `${window.location.origin}/?herd=${herd.key}&h=${encodeURIComponent(herd.name)}`;
}
