import { ROUND_WINDOWS, type RoundWindow } from '../lib/roundWindow'
import { type SimFilter } from '../lib/roundSim'
import { shownSimFilters } from '../lib/shownSimFilters'

/**
 * One drop-down in the top ribbon. These were rows of pills; with a sim row and a rounds row side by
 * side they pushed Edit Bag and New Session onto a second line (Brian, 22 Dec).
 */
function RibbonSelect<T extends string>({ label, className, value, options, onChange }: {
  label: string
  className: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (next: T) => void
}) {
  return (
    <div className={className}>
      <select aria-label={label} onChange={(event) => onChange(event.target.value as T)} value={value}>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
      <svg aria-hidden="true" focusable="false" height="6" viewBox="0 0 10 6" width="10">
        <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
      </svg>
    </div>
  )
}

/** Last 6 months / Last 5 / Last 15 / All: the same choice on every stats page. */
export function RoundWindowPills({ value, onChange }: { value: RoundWindow; onChange: (next: RoundWindow) => void }) {
  const options = ROUND_WINDOWS.map(([id, label]) => [id, id === 'five' || id === 'fifteen' ? `${label} rounds` : id === 'all' ? 'All rounds' : label] as const)
  return <RibbonSelect className="round-window-pills" label="Rounds included" onChange={onChange} options={options} value={value} />
}

/** All sims / GSPro / Muni: shown only to players with rounds in both. */
export function SimFilterPills({ value, onChange }: { value: SimFilter; onChange: (next: SimFilter) => void }) {
  return <RibbonSelect className="round-window-pills sim-filter-pills" label="Sim" onChange={onChange} options={shownSimFilters()} value={value} />
}
