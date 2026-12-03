import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';
import { GOAL_COLOR, STATUSES, childrenOf, goalsBefore, isGoal, isSatisfied, statusMeta, statusOf, storiesLeadingTo } from '../status';
import { blockersOf, isAgentActive, statusLabel } from './StoryCard';
import './StoryGraph.css';

// Horizontal distance between dependency depths: depth 0 on the left, later work to the right.
const COLUMN_GAP = 230;
const GOAL_HALF = 28;
const DOUBLE_CLICK_MS = 350;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function wrapTitle(title, maxChars, maxLines) {
  const lines = [];
  let line = '';
  for (const word of title.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= maxChars || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  const clipped = lines.slice(0, maxLines).map((l) => (l.length > maxChars ? `${l.slice(0, maxChars - 1)}…` : l));
  if (lines.length > maxLines) clipped[maxLines - 1] = `${clipped[maxLines - 1].slice(0, maxChars - 1)}…`;
  return clipped;
}

// The bubbles at one level (top level, or the sub-stories of `focusId`), the arrows between them,
// and how far right each sits. Dependencies that involve deeper sub-stories are lifted to the
// bubble at this level that contains them.
function buildModel(items, focusId) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const level = items.filter((i) => (focusId ? i.parentId === focusId : !i.parentId));
  const levelIds = new Set(level.map((n) => n.id));
  const repOf = (id) => {
    let cur = byId.get(id);
    for (let guard = 0; cur && !levelIds.has(cur.id) && guard < 50; guard += 1) cur = cur.parentId ? byId.get(cur.parentId) : null;
    return cur && levelIds.has(cur.id) ? cur.id : null;
  };

  const edgeMap = new Map();
  for (const item of items) {
    for (const dep of item.dependsOn || []) {
      const from = repOf(dep);
      const to = repOf(item.id);
      if (!from || !to || from === to) continue;
      const key = `${from}>${to}`;
      const direct = from === dep && to === item.id;
      if (!edgeMap.has(key) || (direct && !edgeMap.get(key).direct)) edgeMap.set(key, { key, from, to, direct });
    }
  }
  const edges = [...edgeMap.values()];

  const preds = new Map(level.map((n) => [n.id, []]));
  for (const e of edges) preds.get(e.to).push(e.from);
  const depth = new Map();
  const onPath = new Set();
  const depthOf = (id) => {
    if (depth.has(id)) return depth.get(id);
    if (onPath.has(id)) return 0;
    onPath.add(id);
    const d = Math.max(0, ...preds.get(id).map((p) => depthOf(p) + 1));
    onPath.delete(id);
    depth.set(id, d);
    return d;
  };
  level.forEach((n) => depthOf(n.id));

  const countInside = (id) => childrenOf(id, items).reduce((sum, c) => sum + 1 + countInside(c.id), 0);
  const radius = new Map(level.map((n) => [n.id, isGoal(n) ? GOAL_HALF * Math.SQRT2 + 4 : 42 + Math.min(18, countInside(n.id) * 3)]));

  // When looking inside a story: what it, its ancestors, or its sub-stories wait on outside this view.
  let external = [];
  if (focusId) {
    const inside = new Set([focusId]);
    const stack = [focusId];
    while (stack.length) {
      for (const c of childrenOf(stack.pop(), items)) {
        inside.add(c.id);
        stack.push(c.id);
      }
    }
    const ids = new Set();
    for (let cur = byId.get(focusId); cur; cur = cur.parentId ? byId.get(cur.parentId) : null) (cur.dependsOn || []).forEach((d) => ids.add(d));
    for (const i of items) if (inside.has(i.id) && i.id !== focusId) (i.dependsOn || []).filter((d) => !inside.has(d)).forEach((d) => ids.add(d));
    external = [...ids].map((id) => byId.get(id)).filter(Boolean);
  }

  const key = [focusId, level.map((n) => `${n.id}:${depth.get(n.id)}:${radius.get(n.id)}`).join(','), edges.map((e) => e.key).join(',')].join('|');
  return { byId, level, edges, depth, radius, external, key };
}

// Claude can draft sub-stories for a story nobody has started yet.
const canBreakDown = (item) => !isGoal(item) && ['idea', 'backlog'].includes(statusOf(item)) && !item.agentStatus && !item.planning;

function StoryGraph({ project, items, allStories, onOpen, onCreate, onUpdate, onPlan, onDelete, onStart, onStop, onAccept }) {
  const [focusId, setFocusId] = useState(null);
  const [selection, setSelection] = useState(null); // { node: id } or { edge: key }
  const [view, setView] = useState({ x: 80, y: 280, k: 1 });
  const [connect, setConnect] = useState(null); // { from, x, y } while dragging a new arrow
  const [newTitle, setNewTitle] = useState('');
  const [, setFrame] = useState(0);

  const svgRef = useRef(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const nodesRef = useRef(new Map()); // id -> d3 node, kept across polls so bubbles don't jump
  const simRef = useRef(null);
  const dragRef = useRef(null);
  const fitPendingRef = useRef(true);
  const lastClickRef = useRef({ id: null, t: 0 });

  const focus = focusId ? items.find((i) => i.id === focusId) : null;
  const model = useMemo(() => buildModel(items, focus ? focusId : null), [items, focusId, focus]);
  const modelRef = useRef(model);
  modelRef.current = model;
  const { byId, level, edges, external } = model;

  const goTo = (id) => {
    fitPendingRef.current = true;
    setFocusId(id);
    setSelection(null);
  };

  const fit = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const { width, height } = svg.getBoundingClientRect();
    const nodes = modelRef.current.level.map((n) => nodesRef.current.get(n.id)).filter(Boolean);
    if (!nodes.length) {
      setView({ x: width / 2, y: height / 2, k: 1 });
      return;
    }
    const minX = Math.min(...nodes.map((n) => n.x - n.r));
    const maxX = Math.max(...nodes.map((n) => n.x + n.r));
    const minY = Math.min(...nodes.map((n) => n.y - n.r));
    const maxY = Math.max(...nodes.map((n) => n.y + n.r + 22));
    const pad = 56;
    const k = clamp(Math.min((width - pad * 2) / (maxX - minX || 1), (height - pad * 2) / (maxY - minY || 1)), 0.35, 1.2);
    setView({ k, x: width / 2 - ((minX + maxX) / 2) * k, y: height / 2 - ((minY + maxY) / 2) * k });
  }, []);

  // Re-run the layout only when bubbles or arrows change, not on every status poll.
  useEffect(() => {
    const { level: levelNodes, edges: levelEdges, depth, radius } = modelRef.current;
    let added = 0;
    const nodes = levelNodes.map((item) => {
      let n = nodesRef.current.get(item.id);
      if (!n) {
        added += 1;
        n = { id: item.id, x: depth.get(item.id) * COLUMN_GAP + (Math.random() - 0.5) * 60, y: (Math.random() - 0.5) * 240 };
        nodesRef.current.set(item.id, n);
      }
      n.depth = depth.get(item.id);
      n.r = radius.get(item.id);
      return n;
    });
    const sim = forceSimulation(nodes)
      .force('link', forceLink(levelEdges.map((e) => ({ source: e.from, target: e.to }))).id((d) => d.id).distance(COLUMN_GAP * 0.8).strength(0.12))
      .force('charge', forceManyBody().strength(-420))
      .force('collide', forceCollide((d) => d.r + 18).strength(0.9))
      .force('x', forceX((d) => d.depth * COLUMN_GAP).strength(0.55))
      .force('y', forceY(0).strength(0.06))
      .stop();

    if (fitPendingRef.current) {
      sim.tick(220);
      fitPendingRef.current = false;
      fit();
      sim.alpha(0.08);
    } else {
      sim.alpha(added ? 0.6 : 0.3);
    }
    // When several bubbles arrive at once (Claude finished planning), bring them all into view once they settle.
    const refit = added > 1 ? setTimeout(fit, 900) : 0;
    let raf = 0;
    sim.on('tick', () => {
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        setFrame((f) => f + 1);
      });
    });
    sim.restart();
    simRef.current = sim;
    setFrame((f) => f + 1);
    return () => {
      sim.stop();
      cancelAnimationFrame(raf);
      clearTimeout(refit);
    };
  }, [model.key, fit]);

  const zoomAt = (sx, sy, factor) =>
    setView((v) => {
      const k = clamp(v.k * factor, 0.3, 2.5);
      return { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k };
    });

  useEffect(() => {
    const svg = svgRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const zoomCenter = (factor) => {
    const { width, height } = svgRef.current.getBoundingClientRect();
    zoomAt(width / 2, height / 2, factor);
  };

  const toGraph = (e) => {
    const rect = svgRef.current.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (e.clientX - rect.left - v.x) / v.k, y: (e.clientY - rect.top - v.y) / v.k };
  };

  const nodeAt = (p) =>
    modelRef.current.level.find((item) => {
      const n = nodesRef.current.get(item.id);
      return n && Math.hypot(n.x - p.x, n.y - p.y) <= n.r + 4;
    });

  const link = async (fromId, toId) => {
    const target = byId.get(toId);
    if (!target || (target.dependsOn || []).includes(fromId)) return;
    await onUpdate(toId, { dependsOn: [...(target.dependsOn || []), fromId] });
  };

  const unlink = async (edge) => {
    const target = byId.get(edge.to);
    await onUpdate(edge.to, { dependsOn: (target.dependsOn || []).filter((d) => d !== edge.from) });
    setSelection(null);
  };

  const capture = (e) => svgRef.current.setPointerCapture(e.pointerId);

  const onBackgroundDown = (e) => {
    if (e.button !== 0) return;
    dragRef.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y, moved: false };
    capture(e);
  };

  const onNodeDown = (id) => (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragRef.current = { kind: 'node', id, sx: e.clientX, sy: e.clientY, moved: false };
    capture(e);
  };

  const onHandleDown = (id) => (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dragRef.current = { kind: 'connect', from: id };
    setConnect({ from: id, ...toGraph(e) });
    capture(e);
  };

  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.kind === 'connect') {
      const p = toGraph(e);
      setConnect((c) => c && { ...c, ...p });
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    d.moved = true;
    if (d.kind === 'pan') setView((v) => ({ ...v, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }));
    if (d.kind === 'node') {
      const n = nodesRef.current.get(d.id);
      const p = toGraph(e);
      n.fx = p.x;
      n.fy = p.y;
      simRef.current?.alphaTarget(0.15).restart();
    }
  };

  const openInside = (id) => {
    const item = byId.get(id);
    if (item && !isGoal(item)) goTo(id);
  };

  const onPointerUp = (e) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.kind === 'pan' && !d.moved) setSelection(null);
    if (d.kind === 'node') {
      if (d.moved) {
        simRef.current?.alphaTarget(0); // a dragged bubble stays where you put it
      } else {
        const now = Date.now();
        const last = lastClickRef.current;
        lastClickRef.current = { id: d.id, t: now };
        if (last.id === d.id && now - last.t < DOUBLE_CLICK_MS) openInside(d.id);
        else setSelection({ node: d.id });
      }
    }
    if (d.kind === 'connect') {
      setConnect(null);
      const target = nodeAt(toGraph(e));
      if (target && target.id !== d.from) link(d.from, target.id);
    }
  };

  const rearrange = () => {
    for (const item of level) {
      const n = nodesRef.current.get(item.id);
      if (n) n.fx = n.fy = null;
    }
    fitPendingRef.current = true;
    simRef.current?.alpha(0.9).restart();
    setTimeout(fit, 900);
  };

  // New bubbles appear in the middle of what you're looking at.
  const seedAtCenter = (id, dx = 0) => {
    const { width, height } = svgRef.current.getBoundingClientRect();
    const v = viewRef.current;
    nodesRef.current.set(id, { id, x: (width / 2 - v.x) / v.k + dx, y: (height / 2 - v.y) / v.k + (Math.random() - 0.5) * 40 });
  };

  const addIdea = async (e) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const res = await onCreate({ title, status: 'idea', projectId: project.id, parentId: focusId });
    if (!res) return;
    seedAtCenter(res.data.id);
    setNewTitle('');
    setSelection({ node: res.data.id });
  };

  const goals = items.filter(isGoal);
  const addGoal = async () => {
    const previous = [...goals].sort((a, b) => (model.depth.get(b.id) ?? 0) - (model.depth.get(a.id) ?? 0))[0];
    const res = await onCreate({ kind: 'goal', title: `v${goals.length + 1}`, projectId: project.id, dependsOn: previous ? [previous.id] : [] });
    if (!res) return;
    const prevNode = previous && nodesRef.current.get(previous.id);
    if (prevNode) nodesRef.current.set(res.data.id, { id: res.data.id, x: prevNode.x + COLUMN_GAP, y: prevNode.y });
    else seedAtCenter(res.data.id);
    setSelection({ node: res.data.id });
  };

  const crumbs = [];
  for (let cur = focus; cur; cur = cur.parentId ? byId.get(cur.parentId) : null) crumbs.unshift(cur);

  const selectedItem = selection?.node ? byId.get(selection.node) : null;
  const selectedEdge = selection?.edge ? edges.find((e) => e.key === selection.edge) : null;
  // Bubbles placed by hand (new idea, next version) exist before the layout has sized them.
  const pos = (id) => {
    const n = nodesRef.current.get(id);
    if (n && n.r === undefined) n.r = model.radius.get(id);
    return n;
  };

  const edgePath = (edge) => {
    const a = pos(edge.from);
    const b = pos(edge.to);
    if (!a || !b || a.x === undefined || b.x === undefined) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    // Arrows that skip a column arc over the bubbles in between instead of running under them.
    const span = Math.abs((model.depth.get(edge.to) ?? 0) - (model.depth.get(edge.from) ?? 0));
    const bend = span > 1 ? len * 0.22 : 0;
    const c = { x: (a.x + b.x) / 2 + (dy / len) * bend, y: (a.y + b.y) / 2 - (dx / len) * bend };
    const toward = (p, r) => {
      const ux = c.x - p.x;
      const uy = c.y - p.y;
      const l = Math.hypot(ux, uy) || 1;
      return { x: p.x + (ux / l) * r, y: p.y + (uy / l) * r };
    };
    const s = toward(a, a.r);
    const e = toward(b, b.r + 4);
    return bend ? `M${s.x},${s.y} Q${c.x},${c.y} ${e.x},${e.y}` : `M${s.x},${s.y} L${e.x},${e.y}`;
  };

  return (
    <div className="story-graph">
      <div className="graph-toolbar">
        <nav className="graph-crumbs" aria-label="Story levels">
          <button onClick={() => goTo(null)} aria-current={focus ? undefined : 'page'}>
            All of {project.name}
          </button>
          {crumbs.map((c) => (
            <React.Fragment key={c.id}>
              <span className="graph-crumb-sep" aria-hidden="true">
                ›
              </span>
              <button onClick={() => goTo(c.id)} aria-current={c.id === focusId ? 'page' : undefined} title={c.title}>
                {c.title}
              </button>
            </React.Fragment>
          ))}
        </nav>
        <form className="graph-add" onSubmit={addIdea}>
          <input
            className="input-title"
            placeholder={focus ? `Add a sub-story to “${focus.title}”…` : 'Add an idea…'}
            aria-label={focus ? 'New sub-story title' : 'New idea title'}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <button className="btn-secondary" type="submit" disabled={!newTitle.trim()}>
            + {focus ? 'Sub-story' : 'Idea'}
          </button>
        </form>
        {!focus && (
          <button className="btn-secondary graph-add-goal" onClick={addGoal} title="Add the next milestone after the latest goal, then plan the stories it needs">
            + Next version
          </button>
        )}
      </div>

      {focus && external.length > 0 && (
        <div className="graph-waits">
          <span>Everything here also waits on</span>
          {external.map((x) => (
            <span key={x.id} className={`graph-chip ${isSatisfied(x) ? 'is-satisfied' : ''}`} style={{ '--c': isGoal(x) ? GOAL_COLOR : statusMeta(x).color }}>
              {isGoal(x) ? '◆ ' : ''}
              {x.title}
            </span>
          ))}
        </div>
      )}

      <div className="graph-stage">
        <svg
          ref={svgRef}
          className="graph-canvas"
          onPointerDown={onBackgroundDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            dragRef.current = null;
            setConnect(null);
          }}
          role="group"
          aria-label={focus ? `Sub-stories of ${focus.title}` : `Story map for ${project.name}`}
        >
          <defs>
            <marker id="graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#64748b" />
            </marker>
            <marker id="graph-arrow-active" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={GOAL_COLOR} />
            </marker>
          </defs>
          <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            {edges.map((edge) => {
              const d = edgePath(edge);
              if (!d) return null;
              const selected = selection?.edge === edge.key;
              return (
                <g key={edge.key}>
                  <path
                    d={d}
                    className={`graph-edge ${edge.direct ? '' : 'is-lifted'} ${selected ? 'is-selected' : ''}`}
                    markerEnd={`url(#${selected ? 'graph-arrow-active' : 'graph-arrow'})`}
                  />
                  <path
                    d={d}
                    className="graph-edge-hit"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelection({ edge: edge.key });
                    }}
                  />
                </g>
              );
            })}

            {connect && pos(connect.from) && (
              <line className="graph-edge is-drafting" x1={pos(connect.from).x} y1={pos(connect.from).y} x2={connect.x} y2={connect.y} markerEnd="url(#graph-arrow-active)" />
            )}

            {level.map((item) => {
              const n = pos(item.id);
              if (!n || n.x === undefined) return null;
              const selected = selection?.node === item.id;
              const select = (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelection({ node: item.id });
                }
              };

              if (isGoal(item)) {
                const deps = storiesLeadingTo(item, items);
                const done = deps.filter(isSatisfied).length;
                return (
                  <g
                    key={item.id}
                    className={`graph-node graph-goal ${item.reached ? 'is-reached' : ''} ${selected ? 'is-selected' : ''}`}
                    transform={`translate(${n.x},${n.y})`}
                    onPointerDown={onNodeDown(item.id)}
                    onKeyDown={select}
                    tabIndex={0}
                    role="button"
                    aria-label={`Goal ${item.title}, ${item.reached ? 'reached' : `${done} of ${deps.length} stories accepted`}${item.planning ? ', Claude is planning it' : ''}`}
                  >
                    {item.planning && <circle className="graph-planning" r={n.r + 8} />}
                    <rect className="graph-goal-body" x={-GOAL_HALF} y={-GOAL_HALF} width={GOAL_HALF * 2} height={GOAL_HALF * 2} rx="5" transform="rotate(45)" />
                    <text className="graph-goal-count" textAnchor="middle" y="4">
                      {item.reached ? '✓' : `${done}/${deps.length}`}
                    </text>
                    <text className="graph-goal-title" textAnchor="middle" y={n.r + 14}>
                      {item.title.length > 24 ? `${item.title.slice(0, 23)}…` : item.title}
                    </text>
                    <g className="graph-handle" transform={`translate(${n.r - 4},0)`} onPointerDown={onHandleDown(item.id)}>
                      <circle r="8" />
                      <text textAnchor="middle" y="4">
                        +
                      </text>
                    </g>
                  </g>
                );
              }

              const status = statusOf(item);
              const subCount = childrenOf(item.id, items).length;
              const lines = wrapTitle(item.title, 13, subCount ? 2 : 3);
              const blocked = status === 'backlog' && item.blockerIds?.length > 0;
              return (
                <g
                  key={item.id}
                  className={`graph-node ${status === 'idea' ? 'is-idea' : ''} ${selected ? 'is-selected' : ''}`}
                  style={{ '--c': statusMeta(item).color }}
                  transform={`translate(${n.x},${n.y})`}
                  onPointerDown={onNodeDown(item.id)}
                  onKeyDown={select}
                  tabIndex={0}
                  role="button"
                  aria-label={`${item.title}, ${statusLabel(item)}${subCount ? `, ${subCount} sub-stories` : ''}${blocked ? ', waiting on other stories' : ''}${item.planning ? ', Claude is breaking it down' : ''}`}
                >
                  {isAgentActive(item) && <circle className="graph-pulse" r={n.r + 6} />}
                  {item.planning && <circle className="graph-planning" r={n.r + 9} />}
                  {subCount > 0 && <circle className="graph-node-ring" r={n.r + 5} />}
                  <circle className="graph-node-body" r={n.r} />
                  <text className="graph-node-label" textAnchor="middle">
                    {lines.map((l, i) => (
                      <tspan key={i} x="0" y={(i - (lines.length - 1) / 2) * 14 + 4 - (subCount ? 6 : 0)}>
                        {l}
                      </tspan>
                    ))}
                  </text>
                  {subCount > 0 && (
                    <text className="graph-node-meta" textAnchor="middle" y={n.r - 14}>
                      {subCount} inside
                    </text>
                  )}
                  {blocked && (
                    <g className="graph-lock" transform={`translate(${-n.r * 0.68},${-n.r * 0.68})`} aria-hidden="true">
                      <circle r="9" />
                      <rect x="-3.5" y="-1" width="7" height="5.5" rx="1" />
                      <path d="M-2.2,-1 v-1.8 a2.2,2.2 0 0 1 4.4,0 v1.8" />
                    </g>
                  )}
                  <g className="graph-handle" transform={`translate(${n.r},0)`} onPointerDown={onHandleDown(item.id)}>
                    <circle r="8" />
                    <text textAnchor="middle" y="4">
                      +
                    </text>
                  </g>
                </g>
              );
            })}
          </g>
        </svg>

        {level.length === 0 && (
          <div className="graph-empty">
            {focus?.planning ? (
              <p>Claude is breaking “{focus.title}” down. The sub-stories will appear here as ideas.</p>
            ) : focus ? (
              <div className="graph-empty-body">
                <p>
                  Nothing inside “{focus.title}” yet.
                  <br />
                  Add sub-stories above, or let Claude draft them from the story and the code.
                </p>
                {focus.planningError && <p className="field-hint warn">{focus.planningError}</p>}
                {canBreakDown(focus) && (
                  <button className="btn-secondary" onClick={() => onPlan(focus.id)}>
                    Break down with Claude
                  </button>
                )}
              </div>
            ) : (
              <p>
                No stories yet.
                <br />
                Add an idea above to start mapping the plan.
              </p>
            )}
          </div>
        )}

        <div className="graph-legend" aria-hidden="true">
          {STATUSES.map((s) => (
            <span key={s.id} className={`graph-legend-item ${s.id === 'idea' ? 'is-idea' : ''}`} style={{ '--c': s.color }}>
              <span className="graph-legend-swatch" />
              {s.label}
            </span>
          ))}
          <span className="graph-legend-item is-goal">
            <span className="graph-legend-swatch" />
            Goal
          </span>
        </div>

        <div className="graph-zoom">
          <button onClick={() => zoomCenter(1 / 1.25)} aria-label="Zoom out">
            −
          </button>
          <button onClick={fit} title="Fit everything on screen">
            Fit
          </button>
          <button onClick={() => zoomCenter(1.25)} aria-label="Zoom in">
            +
          </button>
          <button onClick={rearrange} title="Let every bubble float back into place">
            Tidy
          </button>
        </div>

        {selectedItem && (
          <GraphPanel
            item={selectedItem}
            items={items}
            allStories={allStories}
            onClose={() => setSelection(null)}
            onOpen={onOpen}
            onOpenInside={openInside}
            onUpdate={onUpdate}
            onPlan={onPlan}
            onDelete={async (id) => {
              if ((await onDelete(id)) !== false) setSelection(null);
            }}
            onStart={onStart}
            onStop={onStop}
            onAccept={onAccept}
          />
        )}

        {selectedEdge && (
          <aside className="graph-panel" aria-label="Selected link">
            <div className="graph-panel-head">
              <span className="graph-panel-kicker">Link</span>
              <button className="btn-close" onClick={() => setSelection(null)} aria-label="Close">
                ×
              </button>
            </div>
            <p>
              <strong>{byId.get(selectedEdge.to)?.title}</strong> waits for <strong>{byId.get(selectedEdge.from)?.title}</strong>.
            </p>
            {selectedEdge.direct ? (
              <div className="graph-panel-actions">
                <button className="btn-secondary" onClick={() => unlink(selectedEdge)}>
                  Remove link
                </button>
              </div>
            ) : (
              <p className="field-hint">This link comes from their sub-stories. Open either one to change it.</p>
            )}
          </aside>
        )}
      </div>

      <p className="graph-hint">
        Drag a bubble’s <span className="graph-hint-handle">+</span> onto another to make the second wait for the first. Double-click a bubble to work
        inside it. Drag empty space to pan; scroll to zoom.
      </p>
    </div>
  );
}

// Mark a set of Claude's drafts defined in one go, once you've reviewed them.
function DefineAll({ ideas, label, onUpdate }) {
  const [busy, setBusy] = useState(false);
  if (!ideas.length) return null;
  const defineAll = async () => {
    setBusy(true);
    for (const idea of ideas) await onUpdate(idea.id, { status: 'backlog' });
    setBusy(false);
  };
  return (
    <button className="btn-secondary" onClick={defineAll} disabled={busy} title="Ideas can't be run. Mark them defined once you've checked they say enough.">
      {busy ? 'Marking…' : label}
    </button>
  );
}

function PlanningNote({ children }) {
  return (
    <p className="graph-planning-note" role="status">
      <span className="graph-planning-spinner" aria-hidden="true" />
      {children}
    </p>
  );
}

function GraphPanel({ item, items, allStories, onClose, onOpen, onOpenInside, onUpdate, onPlan, onDelete, onStart, onStop, onAccept }) {
  const [editing, setEditing] = useState(null);
  const [brief, setBrief] = useState(item.description || '');
  useEffect(() => {
    setEditing(null);
    setBrief(item.description || '');
  }, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!editing.title.trim()) return;
    if ((await onUpdate(item.id, { title: editing.title.trim(), description: editing.description })) !== null) setEditing(null);
  };

  const header = (kicker) => (
    <div className="graph-panel-head">
      <span className="graph-panel-kicker">{kicker}</span>
      <button className="btn-close" onClick={onClose} aria-label="Close">
        ×
      </button>
    </div>
  );

  const editForm = editing && (
    <div className="graph-panel-edit">
      <input className="input-title" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} aria-label="Title" autoFocus />
      <textarea
        className="input-description"
        value={editing.description}
        placeholder={isGoal(item) ? 'What does reaching this milestone mean?' : 'What should the agent build?'}
        onChange={(e) => setEditing({ ...editing, description: e.target.value })}
        aria-label="Description"
      />
      <div className="graph-panel-actions">
        <button className="btn-primary" onClick={save} disabled={!editing.title.trim()}>
          Save
        </button>
        <button className="btn-secondary" onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    </div>
  );

  const editButton = (
    <button className="btn-link" onClick={() => setEditing({ title: item.title, description: item.description || '' })}>
      ✎ Edit
    </button>
  );

  if (isGoal(item)) {
    const stories = storiesLeadingTo(item, items);
    const before = goalsBefore(item, items);
    const ideas = stories.filter((s) => s.status === 'idea');
    const shown = stories.slice(0, 8);
    return (
      <aside className="graph-panel" aria-label={`Goal ${item.title}`}>
        {header('◆ Goal')}
        {editForm || (
          <>
            <h3>{item.title}</h3>
            <p className="graph-panel-status" style={{ '--c': GOAL_COLOR }}>
              {item.reached ? 'Reached' : stories.length ? `${stories.filter(isSatisfied).length} of ${stories.length} stories accepted` : 'No stories lead here yet'}
            </p>
            {before.length > 0 && (
              <p className="graph-panel-goal">
                Follows <strong>{before.map((g) => `◆ ${g.title}`).join(', ')}</strong>
              </p>
            )}
          </>
        )}
        {!editing && (
          <>
            {shown.length > 0 && (
              <ul className="graph-panel-list">
                {shown.map((d) => (
                  <li key={d.id} style={{ '--c': statusMeta(d).color }}>
                    <span className="graph-dot" aria-hidden="true" />
                    {d.title}
                    <span className="graph-panel-meta">{statusLabel(d)}</span>
                  </li>
                ))}
                {stories.length > shown.length && <li className="graph-panel-more">and {stories.length - shown.length} more</li>}
              </ul>
            )}

            <div className="graph-panel-section">
              {item.planning ? (
                <PlanningNote>Claude is planning the stories for {item.title}. This takes a minute or two; they’ll appear on the map as ideas.</PlanningNote>
              ) : (
                <>
                  <label className="graph-panel-label" htmlFor={`brief-${item.id}`}>
                    What should {item.title} deliver?
                  </label>
                  <textarea
                    id={`brief-${item.id}`}
                    className="input-description graph-brief"
                    value={brief}
                    placeholder="e.g. Pets can walk around the yard, and owners can save and reload their pets."
                    onChange={(e) => setBrief(e.target.value)}
                    autoFocus={!item.description && !stories.length}
                  />
                  {item.planningError && <p className="field-hint warn">{item.planningError}</p>}
                  <div className="graph-panel-actions">
                    <button className="btn-primary" onClick={() => onPlan(item.id, { description: brief.trim() })} disabled={!brief.trim()}>
                      {stories.length ? 'Plan more stories with Claude' : 'Plan stories with Claude'}
                    </button>
                  </div>
                  <p className="field-hint">
                    Claude reads the repository and drafts the stories this version still needs. They arrive as ideas for you to review{stories.length || before.length ? ', after what’s already planned' : ''}.
                  </p>
                </>
              )}
            </div>

            {ideas.length > 0 && (
              <div className="graph-panel-actions">
                <DefineAll ideas={ideas} label={`Mark ${ideas.length} ${ideas.length === 1 ? 'idea' : 'ideas'} defined`} onUpdate={onUpdate} />
              </div>
            )}
            {!stories.length && !item.planning && <p className="field-hint">Or drag a story’s + onto this goal to count it toward the milestone.</p>}
            <div className="graph-panel-actions">
              {editButton}
              <button className="btn-link danger" onClick={() => onDelete(item.id)}>
                Delete goal
              </button>
            </div>
          </>
        )}
      </aside>
    );
  }

  const status = statusOf(item);
  const meta = statusMeta(item);
  const kids = childrenOf(item.id, items);
  const subCount = kids.length;
  const ideaKids = kids.filter((k) => k.status === 'idea');
  const blockers = blockersOf(item, allStories);
  const goal = item.immediateGoalId && items.find((s) => s.id === item.immediateGoalId);
  const active = isAgentActive(item);
  const notStarted = (status === 'idea' || status === 'backlog') && !item.agentStatus;
  const runTitle = !item.repo
    ? 'Pick a repository first'
    : blockers.length
      ? `Waiting on: ${blockers.map((b) => b.title).join(', ')}`
      : subCount
        ? 'One agent builds this story and all its sub-stories as one pull request'
        : 'Run a Claude agent on this story';

  return (
    <aside className="graph-panel" aria-label={item.title}>
      {header(subCount ? `Story · ${subCount} inside` : 'Story')}
      {editForm || (
        <>
          <h3>{item.title}</h3>
          <p className="graph-panel-status" style={{ '--c': meta.color }}>
            {statusLabel(item)}
            {active && <span className="pulse-dot" />}
          </p>
          {item.description && <p className="graph-panel-desc">{item.description}</p>}
          {goal && (
            <p className="graph-panel-goal">
              Leads to <strong>◆ {goal.title}</strong>
            </p>
          )}
          {blockers.length > 0 && status === 'backlog' && (
            <p className="field-hint warn">Waiting on {blockers.map((b) => `“${b.title}”`).join(', ')}</p>
          )}
        </>
      )}
      {!editing && (
        <>
          <div className="graph-panel-actions">
            {active ? (
              <button className="btn-stop-session" onClick={() => onStop(item.id)}>
                ■ Stop
              </button>
            ) : status === 'idea' ? (
              <button className="btn-primary" onClick={() => onUpdate(item.id, { status: 'backlog' })} title="Ideas can't be run. Mark it defined once it says enough for an agent to build.">
                Mark defined
              </button>
            ) : status === 'done' ? (
              <button className="btn-accept" onClick={() => onAccept(item.id)}>
                ✓ Accept
              </button>
            ) : status !== 'accepted' ? (
              <button className="btn-start-session" onClick={() => onStart(item.id)} disabled={!item.repo || blockers.length > 0} title={runTitle}>
                ▶ {item.agentStatus ? 'Retry' : subCount ? `Run with ${subCount} sub-${subCount === 1 ? 'story' : 'stories'}` : 'Run'}
              </button>
            ) : null}
            {subCount > 0 && (
              <button className="btn-secondary" onClick={() => onOpenInside(item.id)}>
                Open sub-stories
              </button>
            )}
          </div>
          {item.planning ? (
            <PlanningNote>Claude is breaking this down. The sub-stories will appear inside it as ideas.</PlanningNote>
          ) : (
            (canBreakDown(item) || ideaKids.length > 0 || item.planningError) && (
              <div className="graph-panel-section">
                {item.planningError && <p className="field-hint warn">{item.planningError}</p>}
                <div className="graph-panel-actions">
                  {canBreakDown(item) && (
                    <button className="btn-secondary" onClick={() => onPlan(item.id)} disabled={!item.repo} title={item.repo ? 'Claude reads the story and the code, then drafts sub-stories' : 'Pick a repository first'}>
                      {subCount ? 'Suggest more with Claude' : 'Break down with Claude'}
                    </button>
                  )}
                  <DefineAll ideas={ideaKids} label={`Mark ${ideaKids.length} sub-${ideaKids.length === 1 ? 'story' : 'stories'} defined`} onUpdate={onUpdate} />
                </div>
              </div>
            )
          )}
          <div className="graph-panel-actions">
            <button className="btn-link" onClick={() => onOpen(item.id)}>
              Details & log
            </button>
            {!subCount && canBreakDown(item) && (
              <button className="btn-link" onClick={() => onOpenInside(item.id)}>
                Break down by hand
              </button>
            )}
            {editButton}
            {notStarted && status === 'backlog' && item.status === 'backlog' && (
              <button className="btn-link" onClick={() => onUpdate(item.id, { status: 'idea' })}>
                Back to idea
              </button>
            )}
            <button className="btn-link danger" onClick={() => onDelete(item.id)}>
              Delete
            </button>
          </div>
        </>
      )}
    </aside>
  );
}

export default StoryGraph;
