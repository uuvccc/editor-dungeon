import { Outpost } from './Outpost'
import { renderPanel } from './render'
import { EVENTS, GOODS, GOAL_GOLD, SHOP_DESC, START_GOLD } from './world'

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`)
  }
}

function logOf(shop: Outpost) {
  return shop.state.log.join(' | ')
}

function freshShop(seed: number) {
  return new Outpost(seed)
}

/** Buy at wholesale, tag every good at its fair price, then trade out the day */
function runDay(shop: Outpost) {
  const day = shop.state.day
  GOODS.forEach((good) => {
    shop.execute(`price ${good.id} ${good.fair}`)
    shop.execute(`buy ${good.id} ${shop.capacity}`)
  })
  let guard = 0
  while (shop.state.outcome === 'playing' && shop.state.day === day && guard < 20) {
    shop.execute('open')
    guard += 1
  }
}

const shop = freshShop(20261225)

// A new shop opens with a purse and an empty shelf
assert(shop.state.day === 1 && shop.state.slot === 0, 'a new shop starts on day 1, slot 0')
assert(shop.state.gold === START_GOLD, 'a new shop opens with the starting purse')

// Buying stock costs wholesale gold and one slot
shop.execute('buy potion 4')
assert(shop.state.stock.potion === 4, 'buy should stock the shelf')
assert(shop.state.gold === START_GOLD - 40, 'buy should charge the wholesale price')
assert(shop.state.slot === 1, 'buying spends one slot of the day')

// Retagging a good is free
shop.execute('price potion 24')
assert(shop.state.price.potion === 24, 'price should retag the good')
assert(shop.state.slot === 1, 'pricing does not spend a slot')

// Greedy prices sell nothing
shop.execute('price potion 500')
const goldBefore = shop.state.gold
const stockBefore = shop.state.stock.potion
shop.execute('open')
assert(shop.state.gold === goldBefore, 'nobody pays 500 gold for a potion')
assert(shop.state.stock.potion === stockBefore, 'greedy pricing leaves the shelf untouched')
assert(logOf(shop).includes('balked'), 'greedy pricing must be reported')

// A fair price moves stock
shop.execute('price potion 18')
shop.execute('open')
assert(shop.state.stock.potion < stockBefore, 'a fair price should move stock')
assert(shop.state.gold > goldBefore, 'selling should bring gold in')
assert(shop.state.revenueToday > 0, 'revenue should be tracked for the day')

// Empty shelves are reported, and an empty day costs reputation
shop.state.stock.potion = 0
shop.state.stock.torch = 0
shop.state.stock.ration = 0
shop.execute('open')
assert(logOf(shop).includes('shelf was empty'), 'empty shelves must be reported')

// Closing the day pays the rent and rolls the calendar
const dayBefore = shop.state.day
const rentBefore = shop.rent
shop.execute('close')
assert(shop.state.day === dayBefore + 1, 'closing the day advances the calendar')
assert(shop.state.slot === 0, 'a new day starts at slot 0')
assert(shop.state.soldToday === 0, 'daily counters reset at dawn')
assert(logOf(shop).includes(`cost ${rentBefore} gold`), 'day settlement must charge the rent')

// Upgrades need gold, then they stick
shop.state.gold = 10
shop.execute('upgrade shelves')
assert(shop.state.upgrades.shelves !== true, 'an upgrade must be paid for')
shop.state.gold = 60
shop.execute('upgrade shelves')
assert(shop.state.upgrades.shelves === true, 'gold should buy the shelves')
assert(shop.capacity === 14, 'shelves should raise the shelf space')

// Unpaid rent ends the run
const poor = freshShop(99)
poor.state.gold = 0
poor.execute('close')
assert(poor.state.outcome === 'bankrupt', 'unpaid rent must end the run')
poor.execute('open')
assert(logOf(poor).includes('done for this run'), 'a finished run must refuse commands')
poor.execute('restart')
assert(poor.state.outcome === 'playing', 'restart should reopen the shop')
assert(poor.state.day === 1, 'restart should return to day 1')
assert(poor.state.gold === START_GOLD, 'restart should refill the purse')

// Command handling
const probe = freshShop(7)
probe.execute('foo')
assert(logOf(probe).includes('Unknown command'), 'unknown commands must be reported')
probe.execute('help')
assert(logOf(probe).includes('Commands:'), 'help should print the command list')
probe.execute('buy nonsense 2')
assert(logOf(probe).includes('Buy what?'), 'an unknown good must be rejected')
probe.execute('price potion 0')
assert(logOf(probe).includes('above 0'), 'a zero price must be rejected')

// Render every headline and look entry within the panel, with aligned continuations.
const layout = freshShop(123)
const input = 'buy potion 4' + ' '.repeat(60)
for (const event of EVENTS) {
  const news = event.id === 'thieves' ? event.text + ' (30 gold)' : event.text
  layout.state.news = news
  layout.state.log = []
  layout.execute('look')
  const panel = renderPanel(layout.state, input, true).split('\n')
  assert(panel[panel.length - 1] === '> ' + input, 'render must preserve the input line exactly')
  assert(panel.slice(0, -1).every((line) => line.length <= 58), 'panel must fit 58 columns: ' + event.id)

  const start = panel.findIndex((line) => line.startsWith(' ◇ '))
  const end = panel.findIndex((line) => line.startsWith('   Upgrades'))
  assert(start >= 0 && end > start, 'headline must have its own prefix')
  const newsLines = panel.slice(start, end)
  assert(newsLines.slice(1).every((line) => line.startsWith('   ')), 'headline continuations must align')
  assert(newsLines.map((line) => line.slice(3)).join(' ') === news, 'headline must preserve all words')

  const entries: string[][] = []
  for (const line of panel.slice(end + 2)) {
    if (line.startsWith('  · ')) entries.push([line.slice(4)])
    else if (line.startsWith('    ') && entries.length) entries[entries.length - 1].push(line.slice(4))
  }
  assert(entries.map((lines) => lines.join(' ')).join('|') === [...SHOP_DESC, news].join('|'),
    'look must preserve the separate description entries and news')
}

// Width boundary, unchanged short lines, and the hard-wrap fallback for long unbroken text.
layout.state.news = 'a'.repeat(55)
layout.state.log = ['Short entry.', 'b'.repeat(54), 'c'.repeat(55)]
const boundary = renderPanel(layout.state, '', false).split('\n')
assert(boundary.includes(' ◇ ' + 'a'.repeat(55)), 'exact-width headline must stay on one line')
assert(boundary.includes('  · Short entry.'), 'short log entry must stay unchanged')
assert(boundary.includes('  · ' + 'b'.repeat(54)), 'exact-width log entry must stay on one line')
const longEntry = boundary.indexOf('  · ' + 'c'.repeat(54))
assert(longEntry >= 0 && boundary[longEntry + 1] === '    c', 'long unbroken log entry must wrap without losing text')
assert(boundary[boundary.length - 1] === '> ', 'empty input line must stay unchanged')

layout.state.news = 'x'.repeat(54) + '🌟'
const unicode = renderPanel(layout.state, '', false).split('\n')
const unicodeStart = unicode.indexOf(' ◇ ' + 'x'.repeat(54))
assert(unicodeStart >= 0 && unicode[unicodeStart + 1] === '   🌟', 'hard-wrapping must keep Unicode surrogate pairs intact')


// A full run: buy at wholesale, sell at a fair price, bank the goal
const merchant = freshShop(20261225)
let days = 0
while (merchant.state.outcome === 'playing' && days < 60) {
  runDay(merchant)
  days += 1
}
assert(merchant.state.outcome === 'win', 'a fair-trading shop should reach the goal')
assert(merchant.state.gold >= GOAL_GOLD, 'the win needs the goal banked')

console.log(`Smoke test passed after ${days} in-game days\n`)
console.log(renderPanel(merchant.state, 'buy potion 4', true))
