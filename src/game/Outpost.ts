import {
  CALM_NEWS,
  capacityFor,
  EVENTS,
  GOOD_ALIASES,
  GOODS,
  GOAL_GOLD,
  rentFor,
  SHOP_DESC,
  SLOTS_PER_DAY,
  START_GOLD,
  UPGRADES,
} from './world'
import type { GoodId, GoodSpec, ShopModifiers, ShopState, UpgradeSpec } from './types'

const LOG_LIMIT = 5
const START_REPUTATION = 20
const CLERK_UPKEEP = 8
const EVENT_CHANCE = 0.55
const REP_GOOD_DAY = 6

function parsePositiveInteger(text: string | undefined) {
  if (!text || !/^\d+$/.test(text)) {
    return undefined
  }
  const value = Number(text)
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

export class Outpost {
  state: ShopState
  private seed: number

  constructor(seed = Date.now()) {
    this.seed = seed >>> 0 || 1
    this.state = this.createState()
    this.push('You unlock the Ember Outpost and flip the sign to OPEN.')
    this.push('Type help for the command list, or buy potion 4 to stock the shelf.')
  }

  get capacity() {
    return capacityFor(this.state.upgrades)
  }

  get rent() {
    return rentFor(this.state.day)
  }

  get upkeep() {
    return this.state.upgrades.clerk ? CLERK_UPKEEP : 0
  }

  restart() {
    this.state = this.createState()
    this.push('You reopen the Ember Outpost with a fresh purse.')
    this.push('Type help for the command list, or buy potion 4 to stock the shelf.')
  }

  /** Run one command, then spend the time it takes */
  execute(raw: string) {
    const text = raw.trim()
    const state = this.state

    if (state.outcome !== 'playing') {
      if (this.isRestart(text)) {
        this.restart()
      } else {
        this.push('The shop is done for this run. Type restart for a new one.')
      }
      return
    }

    if (!text) {
      this.push('Type a command first, then press Enter.')
      return
    }

    const lower = text.toLowerCase()
    const words = lower.split(/\s+/)
    const head = words[0]
    const rest = words.slice(1).join(' ')

    switch (head) {
      case 'open':
      case 'serve':
      case 'trade':
      case '营业':
      case '开门':
        this.openShop()
        return
      case 'buy':
      case 'stock':
      case '进货':
      case '买':
        this.buy(rest)
        return
      case 'price':
      case 'tag':
      case '定价':
      case '设价':
        this.setPrice(rest)
        return
      case 'upgrade':
      case 'up':
      case '升级':
        this.install(rest)
        return
      case 'close':
      case '打烊':
      case '收摊':
        this.closeDay()
        return
      case 'look':
      case 'l':
      case '看':
      case '观察':
        this.describeShop()
        return
      case 'status':
      case 'st':
      case '状态':
        this.summary()
        return
      case 'restart':
      case 'new':
      case '重来':
      case '重开':
        this.restart()
        return
      case 'help':
      case 'h':
      case '?':
      case '帮助':
        this.push('Commands: open · buy <good> <qty> · price <good> <gold> · upgrade · close')
        this.push('Free: look · status · help · restart. Goods: potion, torch, ration.')
        return
      default:
        this.push(`Unknown command: ${text} (type help for the list)`)
    }
  }

  private isRestart(text: string) {
    return /^(restart|new|重来|重开)$/i.test(text)
  }

  private createState(): ShopState {
    const stock: Record<GoodId, number> = { potion: 0, torch: 0, ration: 0 }
    const price: Record<GoodId, number> = { potion: 0, torch: 0, ration: 0 }
    GOODS.forEach((good) => {
      price[good.id] = good.fair
    })
    return {
      day: 1,
      slot: 0,
      gold: START_GOLD,
      reputation: START_REPUTATION,
      stock,
      price,
      upgrades: {},
      modifiers: { costFactor: 1, visitorBonus: 0, priceBonus: 0 },
      news: 'News: the stair is quiet. First day of trading.',
      soldToday: 0,
      revenueToday: 0,
      spentToday: 0,
      log: [],
      outcome: 'playing',
    }
  }

  private push(line: string) {
    this.state.log.push(line)
    if (this.state.log.length > LOG_LIMIT) {
      this.state.log.splice(0, this.state.log.length - LOG_LIMIT)
    }
  }

  private findGood(word: string) {
    const id = GOOD_ALIASES[word]
    return id ? GOODS.find((good) => good.id === id) : undefined
  }

  private costOf(good: GoodSpec) {
    return Math.max(1, Math.round(good.cost * this.state.modifiers.costFactor))
  }

  /** Adventurers pay up to fairPrice * tolerance; reputation and lanterns raise it */
  private tolerance() {
    const state = this.state
    return 1 + state.reputation / 200 + (state.upgrades.lanterns ? 0.15 : 0) + state.modifiers.priceBonus
  }

  private crowdSize() {
    const state = this.state
    const base = 2 + Math.floor(state.reputation / 20)
    const bonus = (state.upgrades.signboard ? 1 : 0) + (state.upgrades.clerk ? 2 : 0)
    return Math.max(0, base + bonus + state.modifiers.visitorBonus + this.roll(-1, 1))
  }

  private pickGood(): GoodSpec {
    const total = GOODS.reduce((sum, good) => sum + good.weight, 0)
    let point = this.next() * total
    for (const good of GOODS) {
      point -= good.weight
      if (point <= 0) {
        return good
      }
    }
    return GOODS[GOODS.length - 1]
  }

  private openShop() {
    const state = this.state
    const crowd = this.crowdSize()
    const sold: Record<GoodId, number> = { potion: 0, torch: 0, ration: 0 }
    let revenue = 0
    let tooDear = 0
    let emptyShelf = 0

    for (let i = 0; i < crowd; i += 1) {
      const good = this.pickGood()
      if (state.stock[good.id] <= 0) {
        emptyShelf += 1
        continue
      }
      const willingness = good.fair * (this.tolerance() + this.roll(-12, 12) / 100)
      if (state.price[good.id] > willingness) {
        tooDear += 1
        continue
      }
      state.stock[good.id] -= 1
      state.gold += state.price[good.id]
      revenue += state.price[good.id]
      sold[good.id] += 1
    }

    const totalSold = sold.potion + sold.torch + sold.ration
    state.soldToday += totalSold
    state.revenueToday += revenue

    this.push(crowd === 0 ? 'Nobody pushes the door open this hour.' : `${crowd} adventurers look over the counter.`)
    if (totalSold > 0) {
      this.push(`Sold ${this.describeSales(sold)} for ${revenue} gold.`)
      state.reputation = Math.min(100, state.reputation + 1)
    }
    if (emptyShelf > 0) {
      this.push(`${emptyShelf} left angry, the shelf was empty.`)
    }
    if (tooDear > 0) {
      this.push(`${tooDear} balked at your prices and walked out.`)
    }
    if (emptyShelf > 0 || tooDear > 0) {
      state.reputation = Math.max(0, state.reputation - 1)
    }

    this.checkGoal()
    this.spendSlot()
  }

  private describeSales(sold: Record<GoodId, number>) {
    const parts: string[] = []
    GOODS.forEach((good) => {
      if (sold[good.id] > 0) {
        parts.push(`${sold[good.id]} ${good.name}`)
      }
    })
    return parts.join(', ')
  }

  private buy(rest: string) {
    const state = this.state
    const words = rest.split(/\s+/).filter(Boolean)
    const good = words.length > 0 ? this.findGood(words[0]) : undefined
    if (!good) {
      this.push('Buy what? Usage: buy potion|torch|ration <qty>')
      return
    }
    const wanted = parsePositiveInteger(words[1] ?? '1')
    if (wanted === undefined) {
      this.push(`Buy how many? Usage: buy ${good.id} <qty>`)
      return
    }
    const unit = this.costOf(good)
    const free = this.capacity - state.stock[good.id]
    if (free <= 0) {
      this.push(`The shelf is full: ${this.capacity} ${good.short} is all it holds.`)
      return
    }
    const affordable = Math.floor(state.gold / unit)
    const count = Math.min(wanted, free, affordable)
    if (count <= 0) {
      this.push(`You cannot afford a single ${good.short} at ${unit} gold.`)
      return
    }
    const total = unit * count
    const lost = wanted - count
    state.gold -= total
    state.stock[good.id] += count
    state.spentToday += total
    this.push(`You buy ${count} ${good.name} at ${unit} gold each (-${total} gold).`)
    if (lost > 0) {
      this.push(lost > free ? 'The shelf is full, no more fits.' : 'That is all your purse covers today.')
    }
    this.spendSlot()
  }

  private setPrice(rest: string) {
    const state = this.state
    const words = rest.split(/\s+/).filter(Boolean)
    const good = words.length > 0 ? this.findGood(words[0]) : undefined
    if (!good) {
      this.push('Price what? Usage: price potion|torch|ration <gold>')
      return
    }
    const value = parsePositiveInteger(words[1])
    if (value === undefined) {
      this.push(`Set a price above 0: price ${good.id} <gold>`)
      return
    }
    state.price[good.id] = value
    const fair = good.fair
    const note = value > fair * 1.5 ? 'greedy' : value > fair ? 'pricey' : 'a fair tag'
    this.push(`You tag the ${good.name} at ${value} gold (${note}).`)
  }

  private install(rest: string) {
    const state = this.state
    const key = rest.trim()
    if (!key) {
      const available = UPGRADES.filter((spec) => !state.upgrades[spec.id])
      if (available.length === 0) {
        this.push('Every upgrade is already installed.')
        return
      }
      available.forEach((spec) => this.push(`${spec.name} ${spec.cost}g, ${spec.desc}`))
      return
    }
    const spec: UpgradeSpec | undefined = UPGRADES.find(
      (item) => item.id === key || item.name.toLowerCase().startsWith(key),
    )
    if (!spec) {
      this.push(`No such upgrade: ${key} (type upgrade for the list)`)
      return
    }
    if (state.upgrades[spec.id]) {
      this.push(`The ${spec.name} is already installed.`)
      return
    }
    if (state.gold < spec.cost) {
      this.push(`The ${spec.name} costs ${spec.cost} gold, you have ${state.gold}.`)
      return
    }
    state.gold -= spec.cost
    state.upgrades[spec.id] = true
    this.push(`You install the ${spec.name}. ${spec.desc}`)
    this.checkGoal()
    this.spendSlot()
  }

  private closeDay() {
    this.push('You latch the door early and count the till.')
    this.settleDay()
  }

  private describeShop() {
    SHOP_DESC.forEach((line) => this.push(line))
    this.push(this.state.news)
  }

  private summary() {
    const state = this.state
    this.push(
      `Day ${state.day} slot ${state.slot}/${SLOTS_PER_DAY} · ${state.gold} gold · rep ${state.reputation} · rent ${this.rent}`,
    )
    this.push(
      GOODS.map((good) => `${good.short} ${state.stock[good.id]}/${this.capacity}@${state.price[good.id]}`).join('  '),
    )
  }

  private spendSlot() {
    const state = this.state
    if (state.outcome !== 'playing') {
      return
    }
    state.slot += 1
    if (state.slot >= SLOTS_PER_DAY) {
      this.settleDay()
    }
  }

  private settleDay() {
    const state = this.state

    if (state.soldToday >= REP_GOOD_DAY) {
      state.reputation = Math.min(100, state.reputation + 2)
    } else if (state.soldToday === 0) {
      state.reputation = Math.max(0, state.reputation - 2)
    }

    const costs = this.rent + this.upkeep
    state.gold -= costs
    this.push(`Day ${state.day} ends, rent and upkeep cost ${costs} gold.`)
    if (state.gold < 0) {
      state.gold = 0
      state.outcome = 'bankrupt'
      this.push('The rent collector takes the last of it and boards the stall up.')
      return
    }

    state.day += 1
    state.slot = 0
    state.soldToday = 0
    state.revenueToday = 0
    state.spentToday = 0
    state.modifiers = { costFactor: 1, visitorBonus: 0, priceBonus: 0 }
    this.rollEvent()
    this.checkGoal()
  }

  private rollEvent() {
    const state = this.state
    const modifiers: ShopModifiers = state.modifiers
    if (!this.chance(EVENT_CHANCE)) {
      state.news = CALM_NEWS
      return
    }
    const event = EVENTS[Math.floor(this.next() * EVENTS.length)]
    const effect = event.effect
    if (effect.kind === 'costFactor') {
      modifiers.costFactor *= effect.value
    } else if (effect.kind === 'visitorBonus') {
      modifiers.visitorBonus += effect.value
    } else if (effect.kind === 'gold') {
      const taken = Math.min(state.gold, effect.value)
      state.gold -= taken
      state.news = taken > 0 ? `${event.text} (${taken} gold)` : event.text
      return
    } else {
      state.reputation = Math.max(0, Math.min(100, state.reputation + effect.value))
    }
    state.news = event.text
  }

  private checkGoal() {
    const state = this.state
    if (state.outcome === 'playing' && state.gold >= GOAL_GOLD) {
      state.outcome = 'win'
      this.push(`You bank ${state.gold} gold and buy the deed to the stair. You win!`)
    }
  }

  private roll(min: number, max: number) {
    return min + Math.floor(this.next() * (max - min + 1))
  }

  private chance(probability: number) {
    return this.next() < probability
  }

  /** xorshift32, so the same seed always replays the same shop */
  private next() {
    let x = this.seed | 0
    if (x === 0) {
      x = 0x9e3779b9 | 0
    }
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.seed = x >>> 0
    return this.seed / 0x100000000
  }
}
