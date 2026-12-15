import type { View } from '../types';

interface Props {
  stack: View[];
  onGoto: (index: number) => void;
}

const crumbName = (v: View) => (v.level === 'global' ? 'World' : v.name);

export default function Breadcrumb({ stack, onGoto }: Props) {
  return (
    <nav className="breadcrumb" aria-label="Region levels">
      {stack.map((v, i) => {
        const last = i === stack.length - 1;
        return (
          <span className="crumb-wrap" key={`${v.level}-${'id' in v ? v.id : 'world'}`}>
            {i > 0 && <span className="crumb-sep" aria-hidden>›</span>}
            {last ? (
              <span className="crumb current" aria-current="page">{crumbName(v)}</span>
            ) : (
              <button className="crumb" onClick={() => onGoto(i)}>{crumbName(v)}</button>
            )}
          </span>
        );
      })}
      {stack.length > 1 && (
        <button className="crumb-up" onClick={() => onGoto(stack.length - 2)} title="Up one level (Esc)">
          ↑ Up
        </button>
      )}
    </nav>
  );
}
