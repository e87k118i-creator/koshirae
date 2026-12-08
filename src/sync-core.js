// Conservative whole-workspace CAS: no silent last-writer-wins.
export function syncDecision(local, base, remote) {
  const encode = (value) =>
    JSON.stringify(value, (key, item) =>
      key === "mediaManifest" ? undefined : item,
    );
  if (!remote) return base?.revision ? "conflict" : "push";
  if (encode(local) === encode(remote.payload)) return "equal";
  if (!base?.payload) {
    const empty = [
      "recipes",
      "ingredients",
      "products",
      "purchases",
      "shopping",
      "cooks",
      "sources",
    ].every((k) => local[k]?.length === 0);
    return empty ? "pull" : "conflict";
  }
  const dirty = encode(local) !== encode(base.payload);
  const changed = remote.revision !== base.revision;
  if (dirty && changed) return "conflict";
  return dirty ? "push" : changed ? "pull" : "equal";
}
export function referencedMedia(data) {
  const ids = new Set();
  function walk(value) {
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (["photoIds", "mediaIds"].includes(key) && Array.isArray(item))
        for (const id of item) ids.add(id);
      else if (key !== "mediaManifest") {
        if (Array.isArray(item)) item.forEach(walk);
        else walk(item);
      }
    }
  }
  walk(data);
  return [...ids];
}
