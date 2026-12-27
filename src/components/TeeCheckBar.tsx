import './TeeCheckBar.css'

export type TeeAsk = Readonly<{ roundId: string; holeNumber: number; yds: number; teeName: string; wasName: string | null }>

/**
 * GSPro's yardage says the player is on other tees than the ones picked at Start a Round. The hole in play is
 * put right straight away; this stays up until they say whether it goes for the rest of the round (Brian, 26 Dec).
 */
export default function TeeCheckBar({ ask, onAnswer }: Readonly<{ ask: TeeAsk; onAnswer: (yes: boolean) => void }>) {
  return (
    <div className="tee-check" role="status" data-tee-from-gspro={ask.teeName}>
      <p>
        <strong>GSPro shows {Math.round(ask.yds)} yd on hole {ask.holeNumber}: that&rsquo;s the {ask.teeName} tees{ask.wasName ? `, not ${ask.wasName}` : ''}.</strong>
        {' '}Use {ask.teeName} for the rest of the round?
      </p>
      <div>
        <button type="button" className="tee-check__yes" onClick={() => onAnswer(true)}>Yes, I&rsquo;m on {ask.teeName}</button>
        <button type="button" onClick={() => onAnswer(false)}>No, {ask.wasName ? <>I&rsquo;m on {ask.wasName}</> : 'keep my pick'}</button>
      </div>
    </div>
  )
}
