import type { MapMetric, Status } from '../types';
import { fileTsToClock, formatCount } from '../api';
import { HEAT_STOPS } from '../map/baseStyle';

interface Props {
  status: Status | null;
  showQuakes: boolean;
  showEvents: boolean;
  onToggleQuakes: () => void;
  onToggleEvents: () => void;
  metric: MapMetric;
  onMetric: (m: MapMetric) => void;
  /** Surge is computed per country, so it is offered on the world map. */
  metricAvailable: boolean;
}

export default function Legend({
  status, showQuakes, showEvents, onToggleQuakes, onToggleEvents, metric, onMetric, metricAvailable,
}: Props) {
  const surge = metricAvailable && metric === 'surge';
  const gradient = `linear-gradient(90deg, ${HEAT_STOPS.map(([p, c]) => `${c} ${Math.round(p * 100)}%`).join(', ')})`;
  const backfillPct = status?.backfill.total
    ? Math.round((status.backfill.done / status.backfill.total) * 100)
    : 0;

  return (
    <div className="legend-cluster">
      <div className="legend-card">
        <div className="legend-head">
          <span className="legend-title">{surge ? 'Coverage surge' : 'Story density'}</span>
          <span className="legend-count">{status?.ready ? `${formatCount(status.articles)} stories` : 'syncing'}</span>
        </div>
        {metricAvailable && (
          <div className="metric-switch" role="radiogroup" aria-label="Shade countries by">
            {(['volume', 'surge'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={metric === m}
                className={`metric-opt${metric === m ? ' on' : ''}`}
                onClick={() => onMetric(m)}
                title={m === 'volume'
                  ? 'Shade by how many stories mention each country'
                  : 'Shade by how much each country’s share of coverage rose in the last 2 hours'}
              >
                {m === 'volume' ? 'Volume' : 'Surging'}
              </button>
            ))}
          </div>
        )}
        <div className="legend-gradient" style={{ background: gradient }} aria-hidden="true" />
        <div className="legend-ends" aria-hidden="true">
          <span>{surge ? 'cooling' : 'quiet'}</span>
          {surge && <span>usual</span>}
          <span>{surge ? '2× usual' : 'most covered'}</span>
        </div>
        <div className="legend-toggles">
          <button
            type="button"
            className={`layer-toggle${showQuakes ? ' on' : ''}`}
            onClick={onToggleQuakes}
            aria-pressed={showQuakes}
            title="Show M2.5+ earthquakes from the last 24 hours (USGS)"
          >
            <span className="dot dot-quake" aria-hidden />
            Earthquakes
            <span className="toggle-src">USGS</span>
          </button>
          <button
            type="button"
            className={`layer-toggle${showEvents ? ' on' : ''}`}
            onClick={onToggleEvents}
            aria-pressed={showEvents}
            title="Show open wildfires, storms, volcanoes and floods (NASA EONET)"
          >
            <span className="dot dot-event" aria-hidden />
            Natural events
            <span className="toggle-src">NASA</span>
          </button>
        </div>
      </div>

      <div className="status-line mono">
        {status?.ready ? (
          <>
            <span>{status.countries} countries</span>
            <span className="meta-sep" aria-hidden>·</span>
            <span>{status.windowHours}h window</span>
            <span className="meta-sep" aria-hidden>·</span>
            <span>feed {fileTsToClock(status.lastFileTs)}</span>
            {status.backfill.active && (
              <span className="backfill" title={`Loading older news slots (${status.backfill.done}/${status.backfill.total})`}>
                <span className="backfill-label">loading history {status.backfill.done}/{status.backfill.total}</span>
                <span className="backfill-track" aria-hidden>
                  <span className="backfill-fill" style={{ width: `${backfillPct}%` }} />
                </span>
              </span>
            )}
          </>
        ) : (
          <span className="backfill-label">connecting to the live wire…</span>
        )}
      </div>
    </div>
  );
}
