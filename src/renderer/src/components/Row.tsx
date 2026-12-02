import type { Item } from '../lib/data'
import { itemKey } from '../lib/data'
import { Card } from './Card'

export function Row({ title, items, wide = false, action }: { title: string; items: Item[]; wide?: boolean; action?: React.ReactNode }): React.JSX.Element | null {
  if (!items.length) return null
  return (
    <section className="row-block">
      <div className="row-head">
        <h2>{title}</h2>
        {action}
      </div>
      <div className={`row-scroll ${wide ? 'row-wide' : ''}`} data-nav-row>
        {items.map((i) => (
          <Card key={itemKey(i)} item={i} wide={wide} />
        ))}
      </div>
    </section>
  )
}
