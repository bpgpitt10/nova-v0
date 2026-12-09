import { ROUND_WINDOWS, type RoundWindow } from '../lib/roundWindow'
import { SIM_FILTERS, type SimFilter } from '../lib/roundSim'

/** Last 6 months / Last 5 / Last 15 / All: the same choice on every stats page. */
export function RoundWindowPills({ value, onChange }: { value: RoundWindow; onChange: (next: RoundWindow) => void }) {
  return (
    <div aria-label="Rounds included" className="round-window-pills" role="group">
      {ROUND_WINDOWS.map(([id, label]) => (
        <button key={id} aria-pressed={value === id} className={value === id ? 'active' : ''} onClick={() => onChange(id)} type="button">
          {label}
        </button>
      ))}
    </div>
  )
}

/** All sims / GSPro / Muni: shown only to players with rounds in both. */
export function SimFilterPills({ value, onChange }: { value: SimFilter; onChange: (next: SimFilter) => void }) {
  return (
    <div aria-label="Sim" className="round-window-pills sim-filter-pills" role="group">
      {SIM_FILTERS.map(([id, label]) => (
        <button key={id} aria-pressed={value === id} className={value === id ? 'active' : ''} onClick={() => onChange(id)} type="button">
          {label}
        </button>
      ))}
    </div>
  )
}
