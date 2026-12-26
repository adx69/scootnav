import { push } from '@zos/router'
import { px } from '@zos/utils'
import { BasePage } from '@zeppos/zml/base-page'
import { W, text, button, fit } from '../shared/ui'
import { COLORS } from '../shared/config'
import { loadActive } from '../shared/active'

Page(
  BasePage({
    build() {
      text({ y: px(44), h: px(46), text: 'ScootNav', text_size: px(38), color: COLORS.accent })
      let y = px(100)
      const ride = loadActive()
      if (ride) {
        // a ride was interrupted (app closed): carry on without network
        button({
          y,
          h: px(70),
          size: px(26),
          color: 0x14532d,
          label: 'Resume: ' + fit(ride.dest && ride.dest.name, 12),
          onClick: () => push({ url: 'page/nav', params: JSON.stringify({ resume: true }) }),
        })
        y += px(78)
      }
      button({ y, h: px(70), label: 'Go to…', onClick: () => push({ url: 'page/places' }) })
      y += px(78)
      button({ y, h: px(70), label: 'Map', onClick: () => push({ url: 'page/free' }) })
      y += px(78)
      if (!ride) {
        button({
          y,
          h: px(70),
          label: 'Demo ride',
          onClick: () => push({ url: 'page/nav', params: JSON.stringify({ demo: true, dest: { name: 'Guduvanchery' } }) }),
        })
        y += px(78)
      }
      // two small buttons side by side along the bottom curve
      const small = { y, h: px(50), w: px(150), size: px(20) }
      button({ ...small, x: Math.round(W / 2) - px(155), label: 'Offline maps', onClick: () => push({ url: 'page/offline' }) })
      button({ ...small, x: Math.round(W / 2) + px(5), label: 'Tests', onClick: () => push({ url: 'page/tests' }) })
    },
  }),
)
