/**
 * Trama: the mark of each specialist, a weave point of 8 x 8 (true = coloured thread on top).
 * Pure ES module, zero dependencies.
 */

const PONTOS = {
  developer: (x, y) => (x + y) % 4 < 2,
  designer: (x, y) => {
    const d = Math.abs(x - 3.5) + Math.abs(y - 3.5);
    return d < 2 || (d > 3 && d < 5) || d > 6;
  },
  'data-scientist': (x, y) => (7 - y <= (x >> 1) * 2 + (y % 2 ? 0 : 1) && x % 2 === 0) || y === 7,
  'tech-lead': (x, y) => (y + (x < 4 ? x : 7 - x)) % 4 < 2,
  'product-manager': (x, y) => ((x >> 1) + (y >> 1)) % 2 === 0,
  'qa-engineer': (x, y) => (x + y) % 2 === 0,
  'code-reviewer': (x, y) => (x < 4 && y < 4) || ((x < 4) !== (y < 4) && (x + y) % 4 < 2),
  researcher: (x, y) => x % 4 === 1 || y % 4 === 1,
  explorer: (x, y) => (y * 3) % 8 === x || (y * 3 + 4) % 8 === x,
  'ai-engineer': (x, y) => x % 4 <= y % 4,
  'security-auditor': (x, y) => x === 0 || y === 0 || (x > 2 && x < 6 && y > 2 && y < 6),
  debugger: (x, y) => x === y || x === 7 - y || (x > 2 && x < 5 && y > 2 && y < 5),
  guardian: (x, y) => ((x < 2 || x > 5) && (y < 2 || y > 5)) || (x > 2 && x < 5) || (y > 2 && y < 5),
  'tech-writer': (x, y) => y % 2 === 0 && !(y === 6 && x > 4) && !(y === 2 && x > 5),
  devops: (x, y) => y % 4 < 2,
  committer: (x, y) => !(x > 1 && x < 6 && y > 1 && y < 6) || (x > 2 && x < 5 && y > 2 && y < 5),
};
const LISO = () => true;

export const AGENTES_COM_MARCA = Object.keys(PONTOS);

/** Agent name (with or without @) -> embedded SVG address, to be used as a CSS mask. Unknown names get a plain mark. */
export function marca(agente) {
  const nome = String(agente ?? '').replace(/^@/, '');
  const ponto = Object.hasOwn(PONTOS, nome) ? PONTOS[nome] : LISO;
  let d = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (ponto(x, y)) d += `M${x} ${y}h1v1h-1z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges"><path d="${d}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
