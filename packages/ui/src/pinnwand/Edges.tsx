import { Component } from 'preact';
import { arrowHead, colorValue, curve, edgePath, type Rect } from './geometry.js';
import type { Edge, Side } from './model.js';

/** Connections of the Pinnwand as one SVG layer (6.8): curve, arrow heads at the ends that have one, label. */

interface EdgeProps {
  edge: Edge;
  a: Rect;
  b: Rect;
  selected: boolean;
}

class EdgeView extends Component<EdgeProps> {
  override shouldComponentUpdate(n: EdgeProps): boolean {
    const p = this.props;
    return n.edge !== p.edge || n.selected !== p.selected || n.a !== p.a || n.b !== p.b;
  }

  override render() {
    const { edge, a, b, selected } = this.props;
    const p = edgePath(edge, a, b);
    const col = colorValue(edge.farbe) ?? 'var(--pw-line)';
    return (
      <g class={`pw-edge${selected ? ' selected' : ''}`} data-edge={edge.id} style={{ color: col }}>
        <path class="pw-edge-hit" d={p.d} data-edge={edge.id} />
        <path class="pw-edge-line" d={p.d} />
        {edge.nachEnde === 'pfeil' && <polygon class="pw-arrow" points={arrowHead(p.to, p.toSide)} />}
        {edge.vonEnde === 'pfeil' && <polygon class="pw-arrow" points={arrowHead(p.from, p.fromSide)} />}
        {edge.beschriftung && (
          <foreignObject x={p.mid.x - 100} y={p.mid.y - 14} width={200} height={28} class="pw-edge-label-box">
            <div class="pw-edge-label" data-edge={edge.id}>{edge.beschriftung}</div>
          </foreignObject>
        )}
      </g>
    );
  }
}

export function EdgesLayer({ edges, rect, selected, draft }: { edges: Edge[]; rect(id: string): Rect | null; selected: string | null; draft: { from: { x: number; y: number }; side: Side; to: { x: number; y: number } } | null }) {
  return (
    <svg class="pw-edges" aria-hidden="true">
      {edges.map((e) => {
        const a = rect(e.von);
        const b = rect(e.nach);
        if (!a || !b) return null;
        return <EdgeView key={e.id} edge={e} a={a} b={b} selected={selected === e.id} />;
      })}
      {draft && <path class="pw-edge-line pw-draft" d={curve(draft.from, draft.side, draft.to, opposite(draft.side)).d} />}
    </svg>
  );
}

const opposite = (s: Side): Side => (s === 'oben' ? 'unten' : s === 'unten' ? 'oben' : s === 'links' ? 'rechts' : 'links');
