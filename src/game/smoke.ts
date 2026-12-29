import { Outpost } from './Outpost'
import { renderPanel } from './render'
import { GOODS, GOAL_GOLD, START_GOLD } from './world'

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

// A numeric prefix must not turn a typo into a purchase or a new price
for (const input of ['4x', '2.9', '1e2', '9007199254740993']) {
  const store = freshShop(7)
  const price = store.state.price.torch
  store.execute(`buy potion ${input}`)
  assert(logOf(store).includes('Buy how many?'), `reject quantity ${input}`)
  assert(store.state.stock.potion === 0 && store.state.gold === START_GOLD, 'no stock or gold changes')
  store.execute(`price torch ${input}`)
  assert(logOf(store).includes('Set a price above 0'), `reject price ${input}`)
  assert(store.state.price.torch === price, 'preserve the previous price')
  assert(store.state.slot === 0, 'invalid numbers do not spend a slot')
}

probe.execute('buy potion')
assert(probe.state.stock.potion === 1, 'an omitted quantity still buys one item')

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
