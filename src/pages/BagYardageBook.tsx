import { BAG_SIM_LABEL, recordsForSim, type BagSim } from '../lib/bagSim'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Club } from '../lib/bagConfig'
import { formatMiss, type YardageBook, type YardageBookRow } from '../lib/bagYardageBook'
import { BLEND_RULES, type QuickBagClubPrior, type QuickBagPrior } from '../lib/quickBag'
import TheReadLadderExportCard, { type ReadLadderExportRow } from '../components/TheReadLadderExportCard'
import { COURSE_SHOTS_TO_ASK, courseClubNumbers, courseShotCount, splitsByTee, type CourseCarry, type CourseClubNumber } from '../lib/courseClubNumbers'
import type { RoundShotRecord } from '../lib/roundHistory'
import BagQuestionCard from '../components/BagQuestionCard'
import { setKeepNumber } from '../lib/bagQuestion'
import { loadQuickBagInput, saveQuickBagInput } from '../lib/quickBagStore'
import './BagYardageBook.css'

type BagYardageBookProps = {
  book: YardageBook
  onOpenClub: (club: Club, variantId: string) => void
  /** The Quick Bag: starting numbers shown for clubs that don't have 4 good swings yet. */
  startingBag?: QuickBagPrior | null
  /** Course numbers to show instead of the player's saved shots (page previews and tests). */
  courseOverride?: ReadonlyMap<string, CourseClubNumber>
  /** Which sim's bag this is (lib/bagSim); the toggle shows when the player has both. */
  bagSim?: BagSimChoiceProps
}

type CarryScale = { min: number; max: number; ticks: number[] }

/** A player's own variant for a wood off a tee ("Tee", "Off the tee", "3W tee"). */
const isTeeVariant = (name: string) => /\btee\b/i.test(name)

const TICK_STEP = 50
const MISHIT_FLAG_RATE = 0.12

const buildScale = (book: YardageBook): CarryScale => {
  const values = book.clubs
    .flatMap((entry) => [entry.row, ...entry.variants])
    .flatMap((row) =>
      row.needsData
        ? []
        : [row.middleHalf?.low, row.middleHalf?.high, row.stock?.carry, row.pure?.carry],
    )
    .filter((value): value is number => typeof value === 'number')
  if (values.length === 0) {
    return { min: 0, max: 300, ticks: [0, 100, 200, 300] }
  }
  const min = Math.max(0, Math.floor((Math.min(...values) - 10) / TICK_STEP) * TICK_STEP)
  const max = Math.ceil((Math.max(...values) + 10) / TICK_STEP) * TICK_STEP
  const ticks: number[] = []
  for (let tick = min; tick <= max; tick += TICK_STEP) ticks.push(tick)
  return { min, max, ticks }
}

const pct = (value: number) => `${Math.round(value * 100)}%`

function CarryCell({
  value,
  tone,
}: {
  value: YardageBookRow['stock']
  tone: 'stock' | 'pure'
}) {
  if (!value) {
    return <span className="bagbook-empty">–</span>
  }
  return (
    <span className={`bagbook-carry bagbook-carry--${tone}`}>
      <strong>{Math.round(value.carry)}</strong>
      <span>/ {value.total === null ? '–' : Math.round(value.total)}</span>
    </span>
  )
}

/** What the player's own locked-in full swings on the course say (course-shots plan, step 1). */
function CourseCell({ course, keep }: { course?: CourseCarry | null; keep?: { on: boolean; onChange: (on: boolean) => void } | null }) {
  const count = courseShotCount(course)
  if (!course || count == null) {
    return <span className="bagbook-empty" title="No full swings on the course with this club locked in yet">–</span>
  }
  return (
    <span className="bagbook-course-wrap">
      <span className="bagbook-course">
        <strong>{course.carryYds}</strong>
        <span>{count}</span>
      </span>
      {keep ? (
        // "Keep my number" (course-shots plan, step 3): the typed number stands, whatever the course says.
        <label
          className="bagbook-keep"
          title="Looper keeps the number in your starting bag and won't change it from your course shots"
          onClick={(event) => event.stopPropagation()}
        >
          <input type="checkbox" checked={keep.on} onChange={(event) => keep.onChange(event.target.checked)} />
          Keep my number
        </label>
      ) : null}
    </span>
  )
}

/**
 * A wood or hybrid off the tee, when the player has no range swings for it yet: the row is still
 * there (Brian, 8 Dec: tee and ground are two shots, each with its own Stock, Course and Pure),
 * so course tee shots have a home.
 */
function EmptyTeeRow({ course }: { course?: CourseCarry | null }) {
  return (
    <div className="bagbook-row is-variant" role="row">
      <div className="bagbook-cell bagbook-club" role="cell">
        <span className="bagbook-club-open">
          <span className="bagbook-club-name">↳ Off the tee</span>
          <span className="bagbook-club-sub">no range swings yet</span>
        </span>
      </div>
      <div className="bagbook-cell" role="cell"><span className="bagbook-empty">–</span></div>
      <div className="bagbook-cell" role="cell"><CourseCell course={course} /></div>
      <div className="bagbook-cell" role="cell"><span className="bagbook-empty">–</span></div>
      <div className="bagbook-cell bagbook-tee-hint" role="cell">
        Tee shots on the course land here on their own.
      </div>
    </div>
  )
}

function RangeCell({ row, scale }: { row: YardageBookRow; scale: CarryScale }) {
  const span = scale.max - scale.min || 1
  const at = (value: number) => `${((value - scale.min) / span) * 100}%`
  const band = row.middleHalf
  return (
    <div className="bagbook-range">
      <div className="bagbook-range-track" aria-hidden="true">
        <span className="bagbook-range-rule" />
        {band ? (
          <span
            className="bagbook-range-band"
            style={{ left: at(band.low), width: `calc(${at(band.high)} - ${at(band.low)})` }}
          />
        ) : null}
        {row.stock ? (
          <span className="bagbook-range-stock" style={{ left: at(row.stock.carry) }} />
        ) : null}
        {row.pure ? (
          <span className="bagbook-range-pure" style={{ left: at(row.pure.carry) }} />
        ) : null}
      </div>
      <span className="bagbook-range-text">
        {band
          ? `${Math.round(band.low)}–${Math.round(band.high)} yd (±${Math.round((band.high - band.low) / 2)})`
          : '–'}
      </span>
    </div>
  )
}

function DataRow({
  row,
  label,
  scale,
  isVariant,
  variantToggle,
  onOpen,
  starting,
  course,
  note,
  keep,
}: {
  row: YardageBookRow
  label: string
  scale: CarryScale
  isVariant: boolean
  variantToggle?: { open: boolean; count: number; onToggle: () => void }
  /** Quick Bag prior for this club, when the row has no measured numbers yet. */
  starting?: QuickBagClubPrior | null
  /** What the player's own locked-in full swings on the course say this row's shot carries. */
  course?: CourseCarry | null
  /** Added to the line under the name ("off the ground" on a wood's main row). */
  note?: string
  /** "Keep my number" for a starting-bag club with course shots. */
  keep?: { on: boolean; onChange: (on: boolean) => void } | null
  onOpen: () => void
}) {
  const call = row.trust?.call ?? 'Insufficient Data'
  const callSlug = call.toLowerCase().replace(/\s+/g, '-')
  // One mishit number from the range and the course together (Brian, 8 Dec). Course full swings are
  // in the row's own numbers now (lib/courseSessions, 9 Dec), so they're counted there, not added again.
  const mishits = row.mishits
    ? { ...row.mishits, rangeShots: row.mishits.classifiedShots - (row.mishits.courseShots ?? 0), courseShots: row.mishits.courseShots ?? 0 }
    : null
  return (
    // The whole row opens the club for mouse users; the name button is the
    // keyboard/screen-reader target, and its click simply bubbles to the row.
    <div
      className={`bagbook-row is-clickable ${isVariant ? 'is-variant' : ''}`}
      onClick={onOpen}
      role="row"
    >
      <div className="bagbook-cell bagbook-club" role="cell">
        <button
          aria-label={`Open ${label} details`}
          className="bagbook-club-open"
          type="button"
        >
          <span className="bagbook-club-name">
            {isVariant ? '↳ ' : ''}
            {label}
          </span>
          <span className="bagbook-club-sub">
            {row.swings} {row.swings === 1 ? 'swing' : 'swings'}
            {row.needsData ? ' · needs data' : ''}
            {note ? ` · ${note}` : ''}
          </span>

        </button>
        {variantToggle ? (
          <button
            aria-expanded={variantToggle.open}
            className="bagbook-variant-chip"
            onClick={(event) => {
              event.stopPropagation()
              variantToggle.onToggle()
            }}
            type="button"
          >
            {variantToggle.open
              ? 'Hide variants'
              : `+${variantToggle.count} variant${variantToggle.count === 1 ? '' : 's'}`}
          </button>
        ) : null}
      </div>

      {row.needsData ? (
        <>
          <div className="bagbook-cell bagbook-starting-cell" role="cell">
            {starting ? (
              <span className="bagbook-starting">
                <strong>{starting.carryYds}</strong> / {starting.totalYds} · ±{Math.round(starting.lateralSigmaYds)} yd
                {starting.lateralBiasYds !== 0 ? ` · ${formatMiss(starting.lateralBiasYds)}` : ''}
              </span>
            ) : <span className="bagbook-empty">–</span>}
          </div>
          <div className="bagbook-cell" role="cell">
            <CourseCell course={course} keep={keep} />
          </div>
          <div className="bagbook-cell bagbook-needs-data" role="cell">
            {starting ? (
              <>
                Starting bag, from your handicap and carries.{' '}
                {row.swings > 0
                  ? `Learning: ${row.swings} of ${BLEND_RULES.carry.fullAt} swings toward your own number.`
                  : `Hit ${BLEND_RULES.carry.fullAt} good swings and the range takes over.`}
              </>
            ) : (
              'Not in the yardage book until it has 4 good swings. Hit a few on the range to add it.'
            )}
          </div>
        </>
      ) : (
        <>
          <div className="bagbook-cell" role="cell">
            <CarryCell tone="stock" value={row.stock} />
          </div>
          <div className="bagbook-cell" role="cell">
            <CourseCell course={course} />
          </div>
          <div className="bagbook-cell" role="cell">
            <CarryCell tone="pure" value={row.pure} />
          </div>
          <div className="bagbook-cell" role="cell">
            <RangeCell row={row} scale={scale} />
          </div>
          <div className="bagbook-cell bagbook-miss" role="cell">
            {formatMiss(row.missOffline)}
          </div>
          <div className="bagbook-cell bagbook-trust" role="cell">
            <span className={`caddie-call-pill caddie-call-${callSlug}`}>
              {call === 'Insufficient Data' ? 'Needs Data' : call}
            </span>
            <span className="bagbook-trust-score">
              {row.trust ? Math.round(row.trust.score) : '–'}
            </span>
          </div>
          <div className="bagbook-cell bagbook-mishits" role="cell"
            title={mishits ? `${mishits.rangeShots} range ${mishits.rangeShots === 1 ? 'shot' : 'shots'}${mishits.courseShots ? `, ${mishits.courseShots} on the course` : ''}` : undefined}>
            {mishits ? (
              <>
                <span className={mishits.rate >= MISHIT_FLAG_RATE ? 'is-high' : undefined}>
                  {pct(mishits.rate)}
                </span>
                <span className="bagbook-mishits-severe">
                  {mishits.severeRate > 0 ? `${pct(mishits.severeRate)} severe` : 'none severe'}
                </span>
              </>
            ) : (
              <span className="bagbook-empty" title="Not enough swings for the classifier yet">
                –
              </span>
            )}
          </div>
        </>
      )}
    </div>
  )
}

/** Club Ladder PDF rows: every club and variant in the yardage book with numbers. */
export const ladderExportRows = (book: YardageBook): ReadLadderExportRow[] =>
  book.clubs
    .flatMap((entry) => [entry.row, ...entry.variants].map((row) => ({ entry, row })))
    .filter(({ row }) => !row.needsData && row.stock && typeof row.stock.total === 'number')
    .map(({ entry, row }) => {
      const call = row.trust?.call ?? 'Insufficient Data'
      return {
        key: `${row.club}-${row.variantId}`,
        club: row.club,
        clubLabel: entry.label,
        variantId: row.variantId,
        variantLabel: row.variantName,
        carry: row.stock!.carry,
        carryRange: row.spread.carry ?? undefined,
        total: row.stock!.total as number,
        totalRange: row.spread.total ?? undefined,
        offline: row.missOffline ?? 0,
        offlineRange: row.spread.offline ?? undefined,
        score: row.trust ? Math.round(row.trust.score) : 0,
        callTag: call === 'Insufficient Data' ? 'Needs Data' : call,
      }
    })
    .sort((a, b) => a.carry - b.carry)

const pdfDateSlug = (date: Date) => date.toISOString().slice(0, 10)

type BagSimChoiceProps = { sim: BagSim; both: boolean; pick: (sim: BagSim) => void }

/** GSPro / Muni Golf, on the Bag and on its empty state, so an empty bag is never a dead end. */
export function BagSimToggle({ bagSim }: { bagSim?: BagSimChoiceProps }) {
  if (!bagSim?.both) return null
  return (
    <div className="bagbook-sim-toggle" role="group" aria-label="Which sim's bag">
      {(['gspro', 'muni'] as const).map((sim) => (
        <button key={sim} type="button" aria-pressed={bagSim.sim === sim} onClick={() => bagSim.pick(sim)}>{BAG_SIM_LABEL[sim]}</button>
      ))}
    </div>
  )
}

export default function BagYardageBook({ book, onOpenClub, startingBag = null, courseOverride, bagSim }: BagYardageBookProps) {
  const [showAllVariants, setShowAllVariants] = useState(false)
  const exportRef = useRef<HTMLDivElement | null>(null)
  const [exportGeneratedAt, setExportGeneratedAt] = useState(() => new Date())
  const [isExporting, setIsExporting] = useState(false)
  const exportRows = useMemo(() => ladderExportRows(book), [book])

  // Same capture as The Read's ladder PDF: render the card off screen, snapshot it, save.
  const exportLadderPdf = async () => {
    const element = exportRef.current
    if (!element || isExporting || exportRows.length === 0) return
    const generatedAt = new Date()
    setExportGeneratedAt(generatedAt)
    setIsExporting(true)
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')])
      await document.fonts.ready
      await new Promise((resolve) => window.requestAnimationFrame(resolve))
      const canvas = await html2canvas(element, {
        backgroundColor: null,
        scale: Math.max(2, Math.min(4, window.devicePixelRatio * 2)),
        useCORS: true,
      })
      const pdf = new jsPDF({ compress: true, format: [canvas.width, canvas.height], orientation: 'portrait', unit: 'px' })
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, canvas.width, canvas.height)
      pdf.save(`looper-club-ladder-${pdfDateSlug(generatedAt)}.pdf`)
    } catch (error) {
      console.error('Failed to export the Club Ladder PDF', error)
    } finally {
      setIsExporting(false)
    }
  }
  const [expanded, setExpanded] = useState<Set<Club>>(() => new Set())
  // The player's saved course shots, for the "Course:" line on each club (course-shots plan, step 1).
  const [courseRecords, setCourseRecords] = useState<readonly RoundShotRecord[]>([])
  useEffect(() => {
    let active = true
    void import('../lib/roundHistoryData')
      .then((data) => data.loadCountedCourseRecords())
      .then((records) => { if (active) setCourseRecords(records) })
      .catch(() => undefined)
    return () => { active = false }
  }, [])
  const courseNumbers = useMemo(() => {
    const stock = new Map<string, number>()
    book.clubs.forEach((entry) => {
      const carry = entry.row.needsData || !entry.row.stock
        ? startingBag?.clubs.find((club) => club.club === entry.club)?.carryYds
        : entry.row.stock.carry
      if (carry != null) stock.set(entry.club, carry)
    })
    return courseOverride ?? courseClubNumbers(recordsForSim(courseRecords, bagSim?.sim ?? 'gspro'), (club) => stock.get(club) ?? null)
  }, [book, courseRecords, startingBag, courseOverride, bagSim?.sim])
  const keptClubs = new Set(startingBag?.input.rescale?.kept ?? [])
  const keepNumber = (club: string, on: boolean) => {
    const input = loadQuickBagInput()
    if (input) saveQuickBagInput(setKeepNumber(input, club, on))
  }
  const scale = useMemo(() => buildScale(book), [book])
  const anyVariants = book.clubs.some((entry) => entry.variants.length > 0)
  const span = scale.max - scale.min || 1

  const toggleClub = (club: Club) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(club)) next.delete(club)
      else next.add(club)
      return next
    })

  return (
    <section aria-label="Your bag" className="bagbook">
      <BagSimToggle bagSim={bagSim} />
      {courseOverride ? null : <BagQuestionCard where="bag" />}
      <div className="bagbook-table-wrap">
        <div aria-label="Club yardages" className="bagbook-table" role="table">
          <div className="bagbook-row bagbook-head" role="row">
            <span className="bagbook-head-club" role="columnheader">
              Club
              {anyVariants ? (
                <button
                  aria-pressed={showAllVariants}
                  className={`bagbook-all-variants ${showAllVariants ? 'is-on' : ''}`}
                  onClick={() => setShowAllVariants((value) => !value)}
                  type="button"
                >
                  {showAllVariants ? 'Hide variants' : 'All variants'}
                </button>
              ) : null}
            </span>
            <span role="columnheader">Stock</span>
            <span role="columnheader" title="Your full swings on the course with the club locked in">Course</span>
            <span role="columnheader">Pure</span>
            <span aria-label="Carry range" className="bagbook-scale" role="columnheader">
              {scale.ticks.map((tick) => (
                <span key={tick} style={{ left: `${((tick - scale.min) / span) * 100}%` }}>
                  {tick}
                </span>
              ))}
            </span>
            <span role="columnheader">Miss</span>
            <span role="columnheader">Trust</span>
            <span role="columnheader">Mishits</span>
          </div>

          {book.clubs.map((entry) => {
            const open = showAllVariants || expanded.has(entry.club)
            // A wood or hybrid is two shots: off the ground (the main row) and off the tee (always shown).
            const split = splitsByTee(entry.club)
            const teeRow = split ? entry.variants.find((row) => isTeeVariant(row.variantName)) ?? null : null
            const variants = entry.variants.filter((row) => row !== teeRow)
            const usableVariants = variants.filter((row) => !row.needsData).length
            const course: CourseClubNumber | null = courseNumbers.get(entry.club) ?? null
            return (
              <div className="bagbook-group" key={entry.club} role="rowgroup">
                <DataRow
                  isVariant={false}
                  label={entry.label}
                  onOpen={() => onOpenClub(entry.club, entry.row.variantId)}
                  row={entry.row}
                  scale={scale}
                  starting={startingBag?.clubs.find((club) => club.club === entry.club) ?? null}
                  course={course}
                  note={split ? 'off the ground' : undefined}
                  keep={startingBag && (course?.shots ?? 0) >= COURSE_SHOTS_TO_ASK
                    ? { on: keptClubs.has(entry.club), onChange: (on) => keepNumber(entry.club, on) }
                    : null}
                  variantToggle={
                    variants.length > 0
                      ? {
                          open,
                          count: usableVariants || variants.length,
                          onToggle: () => toggleClub(entry.club),
                        }
                      : undefined
                  }
                />
                {teeRow ? (
                  <DataRow
                    isVariant
                    label="Off the tee"
                    onOpen={() => onOpenClub(entry.club, teeRow.variantId)}
                    row={teeRow}
                    scale={scale}
                    course={course?.tee ?? null}
                  />
                ) : split ? <EmptyTeeRow course={course?.tee ?? null} /> : null}
                {open
                  ? variants.map((row) => (
                      <DataRow
                        isVariant
                        key={row.variantId}
                        label={row.variantName}
                        onOpen={() => onOpenClub(entry.club, row.variantId)}
                        row={row}
                        scale={scale}
                      />
                    ))
                  : null}
              </div>
            )
          })}
        </div>
      </div>

      <p className="bagbook-footnote">
        <span>
          <strong>150</strong> / 157 = carry / total
        </span>
        <span>
          <a className="bagbook-starting-link" href="/quick-bag">
            {startingBag ? 'Edit your starting bag' : 'Set up a starting bag (no range needed)'}
          </a>
        </span>
        <span>
          <i className="bagbook-legend-band" aria-hidden="true" />
          middle 50% of carries
        </span>
        <span>
          <i className="bagbook-legend-stock" aria-hidden="true" />
          Stock
        </span>
        <span>
          <i className="bagbook-legend-pure" aria-hidden="true" />
          Pure
        </span>
        <span>Mishits: range and course swings together, left out of Stock, Course and Pure. Trust is the Caddie Score.</span>
        <span>Course = carry from your full swings on the course with the club locked in beside Live Caddie. A wood or hybrid is two shots, off the ground and off the tee, each with its own numbers.</span>
        {exportRows.length > 0 ? (
          <button
            className="bagbook-ladder-pdf"
            disabled={isExporting}
            onClick={exportLadderPdf}
            type="button"
          >
            {isExporting ? 'Saving…' : 'Club Ladder PDF'}
          </button>
        ) : null}
      </p>

      <div aria-hidden="true" className="bagbook-export-capture" ref={exportRef}>
        <TheReadLadderExportCard generatedAt={exportGeneratedAt} rows={exportRows} />
      </div>
    </section>
  )
}
