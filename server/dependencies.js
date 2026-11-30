// A story can list other stories it depends on (`dependsOn`: story ids).
// It is "ready" once every one of them is accepted.

const byId = (all) => new Map(all.map((s) => [s.id, s]));

function blockersOf(story, all) {
  const map = byId(all);
  return (story.dependsOn || []).map((id) => map.get(id)).filter((dep) => dep && dep.status !== 'accepted');
}

// True if `storyId` depending on `depId` would close a loop (depId already reaches storyId).
function createsCycle(storyId, depId, all) {
  const map = byId(all);
  const seen = new Set();
  const stack = [depId];
  while (stack.length) {
    const id = stack.pop();
    if (id === storyId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(map.get(id)?.dependsOn || []));
  }
  return false;
}

// Stories that waited for `acceptedId` and asked to start automatically, now with nothing left blocking them.
function newlyReady(acceptedId, all) {
  return all.filter(
    (s) => s.autoStart && s.status === 'backlog' && !s.agentStatus && (s.dependsOn || []).includes(acceptedId) && !blockersOf(s, all).length
  );
}

module.exports = { blockersOf, createsCycle, newlyReady };
