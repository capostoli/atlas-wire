import type { Status } from '../types';
import { fileTsToClock, formatCount } from '../api';
import { HEAT_STOPS } from '../map/baseStyle';

interface Props {
  status: Status | null;
  showQuakes: boolean;
  showEvents: boolean;
  onToggleQuakes: () => void;
  onToggleEvents: () => void;
}

export default function Legend({ status, showQuakes, showEvents, onToggleQuakes, onToggleEvents }: Props) {
  const gradient = `linear-gradient(90deg, ${HEAT_STOPS.map(([p, c]) => `${c} ${p * 100}%`).join(', ')})`;
  return (
    <div className="legend-cluster">
      <div className="legend-card">
        <div className="legend-row">
          <span className="legend-label">News density</span>
          <span className="legend-gradient" style={{ background: gradient }} aria-hidden />
          <span className="legend-ends">
            <span>quiet</span>
            <span>heavy</span>
          </span>
        </div>
        <div className="legend-toggles">
          <button
            className={`layer-toggle${showQuakes ? ' on' : ''}`}
            onClick={onToggleQuakes}
            aria-pressed={showQuakes}
          >
            <span className="dot dot-quake" aria-hidden /> Earthquakes
            {status?.sources.usgs && <span className="toggle-src">USGS</span>}
          </button>
          <button
            className={`layer-toggle${showEvents ? ' on' : ''}`}
            onClick={onToggleEvents}
            aria-pressed={showEvents}
          >
            <span className="dot dot-event" aria-hidden /> Natural events
            {status?.sources.eonet && <span className="toggle-src">NASA</span>}
          </button>
        </div>
      </div>
      <div className="status-line mono">
        {status?.ready ? (
          <>
            <span>{formatCount(status.articles)} stories</span>
            <span className="sep">/</span>
            <span>{status.windowHours}h window</span>
            <span className="sep">/</span>
            <span>file {fileTsToClock(status.lastFileTs)}</span>
            {status.backfill.active && (
              <>
                <span className="sep">/</span>
                <span className="backfill">
                  loading history {status.backfill.done}/{status.backfill.total}
                </span>
              </>
            )}
          </>
        ) : (
          <span className="backfill">connecting to the live wire…</span>
        )}
      </div>
    </div>
  );
}
