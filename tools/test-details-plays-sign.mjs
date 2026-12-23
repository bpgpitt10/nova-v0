// Details shows each condition the way Simple does: what it does to the yardage the shot plays.
// Brian, 22 Dec, one shot, 147 to the pin playing 143: Simple said -4 and Details said +3.8.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const server = await createServer({ appType: 'custom', logLevel: 'silent', server: { middlewareMode: true } })
try {
  const { default: Panel } = await server.ssrLoadModule('/src/pages/ConditionsMathPanel.tsx')
  // His shot: altitude carries it 4.6 farther, elevation takes 0.6, wind takes 0.2 and moves it 2.0 left.
  const evaluation = {
    club: 'PW', variant: 'Stock', stockCarryYds: 139, modeledCarryYds: 142.8, modeledTotalYds: 143.3, expectedTotalYds: 143.3,
    lateralBiasYds: 0, modeledLateralBiasYds: -1.6, windCarryDeltaYds: -0.2, windLateralDeltaYds: -2,
    airborneCarryDeltaYds: -0.8, airborneLateralDeltaYds: -1.6, altitudeCarryDeltaYds: 4.6, altitudeLateralDeltaYds: 0.3,
    surfaceCarryDeltaYds: 0, surfaceLateralDeltaYds: 0, surfaceLabel: 'Fairway / tee', airAltitudeFt: 2080, bestCandidate: null,
  }
  const html = renderToStaticMarkup(createElement(Panel, {
    evaluation, windMph: 2, windRelativeDeg: 70, hasLiveWind: true, elevationDeltaFt: 2,
  }))
  const row = (label) => {
    const at = html.indexOf(`live-condition-factor">${label}`)
    assert.ok(at > 0, label)
    return html.slice(at).match(/live-condition-distance">([^<]*)</)[1]
  }
  assert.equal(row('Altitude'), '−4.6 yd', 'carries farther, plays shorter')
  assert.equal(row('Elevation'), '+0.6 yd', 'uphill plays longer')
  assert.equal(row('Wind'), '+0.2 yd')
  assert.equal(row('Surface'), '0.0 yd')
  const net = html.slice(html.indexOf('live-condition-net')).match(/<strong>([^<]*)<\/strong><strong>([^<]*)</)
  assert.equal(net[1], '−3.8 yd', "rounds to Simple's −4")
  assert.equal(net[2], '1.6 yd L', 'left and right were already the same in both')
  assert.ok(html.includes('plays 3.8 yd shorter'))
  // Rollout is still the ball's own: carry plus this is the total.
  assert.equal(row('Expected rollout'), '+0.5 yd')
  console.log('details sign matches simple: ok')
} finally { await server.close() }
process.exit(0)
