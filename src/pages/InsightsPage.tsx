import { useEffect, type CSSProperties, type ReactNode } from 'react'
import looperLogo from '../assets/LooperLogo.webp'
import InsightsMethod, { METHOD_HREF } from './InsightsMethod'
import InsightsReadQuiz from './InsightsReadQuiz'
import './InsightsPage.css'

/**
 * The read quiz, then the overview: why a GSPro shot is a sum of settings and
 * why that sum isn't mental math. No account needed.
 *
 * The six measured parts (cards and articles, GSPro 4.1.9) were taken down on
 * 8 Dec 2026. The quiz's answers come from the live caddie's own models, so they
 * stay current as those models change. /insights/method still answers for old links.
 */

const SIGN_IN_HREF = '/'
const SIGN_UP_HREF = '/?signup=1'

/** The colour each cheat sheet row carries, by the stage of the hole it belongs to. */
const AREA_COLOURS: Record<string, string> = {
  fairways: '#76d39b',
  lies: '#c9a46a',
  slopes: '#8bb8ff',
  approaches: '#eab308',
  chipping: '#f97316',
  putting: '#2ec4e6',
}

const CHEAT_SHEET: readonly { stage: string; see: string; rule: ReactNode; part: string }[] = [
  { stage: 'Before you play', see: 'Your range numbers', rule: <>Trust the carries, not the totals. The range starts on Bermuda soft; set it to the course before you warm up.</>, part: 'fairways' },
  { stage: 'Off the tee', see: 'Fairway grass', rule: <>The biggest roll setting. A drive rolls 10 to 22 yards more on Links than Bermuda soft, 4 to 9 less on soft or medium Bentgrass.</>, part: 'fairways' },
  { stage: 'Off the tee', see: 'Fairway firmness', rule: <>Second. Soft to firm adds about 14 yards to a drive on Bermuda. On Bentgrass, irons stop where they land on any firmness.</>, part: 'fairways' },
  { stage: 'From the lie', see: 'Deep rough', rule: <>Take the club that launches highest and still gets there. A 7 iron carried 93; a 3 hybrid 70.</>, part: 'lies' },
  { stage: 'From the lie', see: 'Rough', rule: <>A flyer: about a dozen yards less carry on a 5 iron, then more run.</>, part: 'lies' },
  { stage: 'From the lie', see: 'Sand, first cut, cart path', rule: <>Barely count on a full swing. Sand takes 7% of the ball speed; the first cut about 1%.</>, part: 'lies' },
  { stage: 'From the lie', see: 'Side slope', rule: <>Aim off toward the side the lie readout names: about 3 yards per degree with a hybrid or wood, 2 with a mid iron, 1 with a wedge.</>, part: 'slopes' },
  { stage: 'From the lie', see: 'Up or down slope', rule: <>Irons: ignore it. A hybrid off a downslope loses about 7 yards at 4&deg;, so take loft.</>, part: 'slopes' },
  { stage: 'Into the green', see: 'Green grass', rule: <>Read it before the firmness. Wedges barely care; a 5 iron releases 6 to 13 yards more on Links than Bermuda soft.</>, part: 'approaches' },
  { stage: 'Into the green', see: 'Green firmness', rule: <>Half the grass effect or less. Firm Bentgrass plays like soft Bermuda.</>, part: 'approaches' },
  { stage: 'Into the green', see: 'Stimp, full shots', rule: <>Ignore it. Stimp 8 to 13 moved a full wedge a tenth of a yard.</>, part: 'approaches' },
  { stage: 'Around the green', see: 'Where the chip lands', rule: <>In the fairway, firm or Links adds about half again. Land it shorter.</>, part: 'chipping' },
  { stage: 'Around the green', see: 'Stimp, chips', rule: <>It counts here: stimp 8 to 13 adds about 45%. Green firmness adds a fifth; rough 5 to 10%.</>, part: 'chipping' },
  { stage: 'On the green', see: 'Stimp, putts', rule: <>Learn your pace at 11. Take a quarter off at 8; add a sixth at 13. Ignore the grass and firmness.</>, part: 'putting' },
  { stage: 'On the green', see: 'Slope, putts', rule: <>Counts about two-thirds. Down 2% turns a 10-foot putt into 14. Past 4.7% at stimp 11, or 3.6% at 13, it won&rsquo;t stop.</>, part: 'putting' },
]

const OVERVIEW_COLOUR = '#f2e2b8'

const colourVar = (colour: string) => ({ '--insight-colour': colour }) as CSSProperties

function AccountButton({ colour, children = 'Create a free account' }: { colour?: string; children?: ReactNode }) {
  return (
    <a className="insights-button" href={SIGN_UP_HREF} style={colour ? colourVar(colour) : undefined}>
      {children}
    </a>
  )
}

export default function InsightsPage() {
  const onMethod = window.location.pathname.replace(/\/+$/, '') === METHOD_HREF
  useEffect(() => {
    const previous = document.title
    document.title = onMethod ? 'How I tested · The Looper' : 'Test your read · The Looper'
    // Old posts link to a part (/insights#greens). The parts are gone; the overview still answers #overview.
    const id = decodeURIComponent(window.location.hash.replace(/^#/, ''))
    if (id) window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView())
    return () => {
      document.title = previous
    }
  }, [onMethod])

  return (
    <div className="insights-page" id="top">
      <header className="insights-top">
        <div className="insights-wrap insights-top__row">
          <a className="insights-top__logo" href={onMethod ? '/insights' : '#top'} aria-label={onMethod ? 'Back to the quiz' : 'Back to the top'}>
            <img src={looperLogo} alt="The Looper" />
          </a>
          <nav className="insights-top__nav" aria-label="Account">
            <a className="insights-top__how" href="/tour">How Looper works</a>
            <a href={SIGN_IN_HREF}>Sign in</a>
            <AccountButton />
          </nav>
        </div>
      </header>

      {onMethod ? <InsightsMethod /> : (
        <>
        <section className="insights-hero">
          <div className="insights-wrap">
            <h1>
              Bad reads, not <em>bad swings</em>
            </h1>
            <p className="insights-hero__lead">
              A lot of GSPro misses aren&rsquo;t swing misses. They&rsquo;re bad reads. Test your read against
              Looper&rsquo;s model.
            </p>
          </div>
        </section>

        <InsightsReadQuiz />

        <section className="insights-part" id="overview" style={colourVar(OVERVIEW_COLOUR)}>
          <div className="insights-wrap">
            <p className="insights-eyebrow">The whole picture</p>
            <h2>Every shot is a sum</h2>
            <div className="insights-entry__text insights-overview">
              <p className="insights-lead">
                The ball sits in the rough on a side slope, the green is firm Links and the stimp is 12. Each of those
                is worth a few yards. Added up, they decide whether you&rsquo;re putting for birdie or chipping for par.
              </p>
              <h3>How to think about it</h3>
              <ul>
                <li>
                  <strong>Carry is the only number that travels.</strong> Everything after the ball lands depends on the
                  course: the grass, the firmness, the slope, the stimp.
                </li>
                <li>
                  <strong>Know which settings are big.</strong> Grass type, a bad lie and a side slope move the ball by
                  a club or more. Firmness moves it by yards. Stimp barely touches a full shot, then decides every chip
                  and putt.
                </li>
                <li>
                  <strong>None of it is random.</strong> GSPro does exactly the same thing every time. That&rsquo;s why
                  these rules hold, and why the ones you get wrong cost you the same way every round.
                </li>
              </ul>
              <h3>The cheat sheet</h3>
              <p className="insights-overview__note">
                Rules of thumb, not every number. Typical launch numbers, with Bermuda soft and stimp 11 as the base
                unless it says otherwise.
              </p>
              <div className="insights-cheat" role="table" aria-label="Rules of thumb, tee to cup">
                <div className="insights-cheat__row insights-cheat__head" role="row">
                  <span role="columnheader">When you see</span>
                  <span role="columnheader">Rule of thumb</span>
                </div>
                {CHEAT_SHEET.map((row, index) => {
                  const firstOfStage = index === 0 || CHEAT_SHEET[index - 1].stage !== row.stage
                  const colour = AREA_COLOURS[row.part]
                  return (
                    <div key={row.see}>
                      {firstOfStage ? <p className="insights-cheat__stage">{row.stage}</p> : null}
                      <div className="insights-cheat__row" role="row" style={colour ? colourVar(colour) : undefined}>
                        <strong role="cell">{row.see}</strong>
                        <span role="cell">{row.rule}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
              <h3>Why it can&rsquo;t be mental math</h3>
              <p>
                The quiz at the top is one shot with seven of these on it. Most people can hold one or two of them in their head
                and guess the rest. Doing the whole sum before every shot, for eighteen holes, is the job I built Looper to do: it
                reads the settings, the lie and the slope from GSPro and runs the sum with your own numbers, not these
                typical ones.
              </p>
            </div>
          </div>
        </section>
        </>
      )}

      <section className="insights-close">
        <div className="insights-wrap">
          <h2>You don&rsquo;t have to remember any of this</h2>
          <p>
            The Looper sits beside GSPro and tells you what to hit. It knows the lie, the slope, the wind, the green
            you&rsquo;re landing on and how far your clubs carry.
          </p>
          <AccountButton />
          <p className="insights-close__tour"><a href="/tour">See how it works first →</a></p>
          <p className="insights-close__signin">
            Free, always. Already playing with The Looper? <a href={SIGN_IN_HREF}>Sign in</a>
          </p>
        </div>
      </section>

      <footer className="insights-footer">
        <div className="insights-wrap insights-footer__row">
          <span><a href="/">The Looper · thelooper.golf</a> · <a href="/faq">FAQ and Help</a></span>
          <span>Quiz answers come from the same model the Looper live caddie uses. The Looper is not affiliated with GSPro.</span>
        </div>
      </footer>
    </div>
  )
}
